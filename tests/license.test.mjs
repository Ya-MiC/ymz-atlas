/**
 * 授權碼單元測試（node --test）。所有密鑰對都在測試中臨時產生，只存在記憶體或系統暫存目錄，結束即刪。
 * 跨語言：用 Node 簽發的夾具交給 Rust crate（src-tauri/atlas-license）驗證；未安裝 cargo 時跳過該項。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPair, importSigningKey, issueLicense, b64url } from "../scripts/license-core.mjs";
import { verifyLicense, isLegacyCode } from "../src/license-verify.ts";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function keyring(entries, extra = {}) {
  return {
    schema: "ymz.atlas.license-keyring/1",
    product: "ymz-atlas",
    keys: entries.map(([kid, publicKey, status = "active"]) => ({ kid, alg: "Ed25519", publicKey, status })),
    revokedKids: [],
    revokedLicenseIds: [],
    ...extra,
  };
}

async function fresh() {
  const kp = await generateKeyPair();
  return { ...kp, key: await importSigningKey(kp.privateKeyPkcs8) };
}

async function rejects(p, code) {
  await assert.rejects(p, (e) => e.code === code || (console.error(e), false));
}

test("有效授權碼通過，並帶回 claims", async () => {
  const a = await fresh();
  const { token } = await issueLicense(a.key, { kid: "k1", order: "5ab12345678901234" });
  const c = await verifyLicense(keyring([["k1", a.publicKey]]), token);
  assert.equal(c.kid, "k1");
  assert.equal(c.ord, "5AB12345678901234");
  assert.equal(c.prod, "ymz-atlas");
});

test("竄改 payload 失敗", async () => {
  const a = await fresh();
  const { token } = await issueLicense(a.key, { kid: "k1", order: "ORDER0001" });
  const [, , sig] = token.split(".");
  const forged = b64url(new TextEncoder().encode(JSON.stringify({ v: 1, kid: "k1", prod: "ymz-atlas", lid: "X", ord: "ORDER9999", iat: 1 })));
  await rejects(verifyLicense(keyring([["k1", a.publicKey]]), `ATLAS2.${forged}.${sig}`), "bad-signature");
});

test("錯誤公鑰失敗", async () => {
  const a = await fresh();
  const b = await fresh();
  const { token } = await issueLicense(a.key, { kid: "k1", order: "ORDER0001" });
  await rejects(verifyLicense(keyring([["k1", b.publicKey]]), token), "bad-signature");
});

test("未知 kid 失敗", async () => {
  const a = await fresh();
  const { token } = await issueLicense(a.key, { kid: "k9", order: "ORDER0001" });
  await rejects(verifyLicense(keyring([["k1", a.publicKey]]), token), "unknown-kid");
});

test("多把公鑰時只接受對應 kid", async () => {
  const a = await fresh();
  const b = await fresh();
  const kr = keyring([["ka", a.publicKey, "retired"], ["kb", b.publicKey]]);
  assert.ok(await verifyLicense(kr, (await issueLicense(a.key, { kid: "ka", order: "ORDER0001" })).token));
  assert.ok(await verifyLicense(kr, (await issueLicense(b.key, { kid: "kb", order: "ORDER0002" })).token));
  await rejects(verifyLicense(kr, (await issueLicense(a.key, { kid: "kb", order: "ORDER0003" })).token), "bad-signature");
});

test("撤銷 kid（清單與狀態）與撤銷個別授權 lid", async () => {
  const a = await fresh();
  const { token, claims } = await issueLicense(a.key, { kid: "ka", order: "ORDER0001" });
  await rejects(verifyLicense(keyring([["ka", a.publicKey]], { revokedKids: ["ka"] }), token), "revoked-kid");
  await rejects(verifyLicense(keyring([["ka", a.publicKey, "revoked"]]), token), "revoked-kid");
  await rejects(verifyLicense(keyring([["ka", a.publicKey]], { revokedLicenseIds: [claims.lid] }), token), "revoked-license");
});

test("舊版 ATLAS- 兌換碼一律作廢", async () => {
  const a = await fresh();
  assert.ok(isLegacyCode(" atlas-abcd-ef01-2345-6789-abcd"));
  await rejects(verifyLicense(keyring([["k1", a.publicKey]]), "ATLAS-ABCD-EF01-2345-6789-ABCD"), "legacy");
});

test("格式錯誤與空公鑰環", async () => {
  const a = await fresh();
  const kr = keyring([["k1", a.publicKey]]);
  for (const t of ["", "ATLAS2.", "ATLAS2.abc", "ATLAS2.a.b.c", "ATLAS2.!!!.AAAA", "hello"]) {
    await rejects(verifyLicense(kr, t), "malformed");
  }
  const { token } = await issueLicense(a.key, { kid: "k1", order: "ORDER0001" });
  await rejects(verifyLicense(keyring([]), token), "no-keys");
});

test("沙箱授權碼在正式版被拒；正式簽發不得用 sandbox- kid", async () => {
  const a = await fresh();
  const kr = keyring([["sandbox-2026-12-a", a.publicKey], ["k1", a.publicKey]]);
  const sb = await issueLicense(a.key, { kid: "sandbox-2026-12-a", order: "ORDERSBX01", sandbox: true });
  assert.equal(sb.claims.env, "sandbox");
  await rejects(verifyLicense(kr, sb.token), "sandbox-license");
  await assert.rejects(issueLicense(a.key, { kid: "sandbox-2026-12-a", order: "ORDERSBX02" }));
  await assert.rejects(issueLicense(a.key, { kid: "k1", order: "ORDERSBX03", sandbox: true }));
});

test("與 PR-D BEAD1. 同信封：PEM 私鑰可用；BEAD1. 前綴或 prod 在 Atlas 驗不過", async () => {
  const kp = await generateKeyPair();
  assert.match(kp.privateKeyPem, /^-----BEGIN PRIVATE KEY-----\n/);
  const keyPem = await importSigningKey(kp.privateKeyPem);
  const keyEscaped = await importSigningKey(kp.privateKeyPem.replace(/\n/g, "\\n")); // Worker secret 常見的 \n 字面值
  const kr = keyring([["k1", kp.publicKey]]);
  assert.ok(await verifyLicense(kr, (await issueLicense(keyPem, { kid: "k1", order: "ORDERPEM01" })).token));
  assert.ok(await verifyLicense(kr, (await issueLicense(keyEscaped, { kid: "k1", order: "ORDERPEM02" })).token));
  // 依 PR-D docs/LICENSE-FORMAT.md 的信封，手工做一張 BEAD1. 授權碼
  const enc = new TextEncoder();
  const claims = { v: 1, kid: "k1", prod: "ymzz-bead-atlas", lid: "L1", ord: "ORDERBEAD1", iat: 1 };
  const p = b64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, keyPem, enc.encode(`BEAD1.${p}`)));
  await rejects(verifyLicense(kr, `BEAD1.${p}.${b64url(sig)}`), "malformed");
  await rejects(verifyLicense(kr, `ATLAS2.${p}.${b64url(sig)}`), "bad-signature");
  const sig2 = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, keyPem, enc.encode(`ATLAS2.${p}`)));
  await rejects(verifyLicense(kr, `ATLAS2.${p}.${b64url(sig2)}`), "wrong-product");
});

test("內嵌公鑰環只含公鑰，且舊對稱方案 kid 已撤銷", () => {
  const raw = readFileSync(join(root, "src/license-keyring.json"), "utf8");
  const kr = JSON.parse(raw);
  assert.equal(kr.schema, "ymz.atlas.license-keyring/1");
  assert.ok(kr.revokedKids.includes("legacy-sha256-v1"));
  assert.ok(!/private|secret|MC4CAQAwBQYDK2Vw/i.test(raw), "公鑰環含疑似私鑰字樣");
  for (const k of kr.keys) {
    assert.equal(k.alg, "Ed25519");
    assert.match(k.publicKey, /^[A-Za-z0-9_-]{43}$/);
  }
});

test("網站與前端原始碼不再能生成授權碼", () => {
  const redeem = readFileSync(join(root, "website/redeem.html"), "utf8");
  // 用 assert.ok 而不是 doesNotMatch：失敗時不把檔案內容印進 CI 日誌
  assert.ok(!/crypto\.subtle|SECRET|sha256|codeFromTxn/i.test(redeem), "website/redeem.html 仍含生成兌換碼的程式");
  for (const f of ["src/license.ts", "src/license-verify.ts", "src/api.ts", "src/App.vue"]) {
    const s = readFileSync(join(root, f), "utf8");
    assert.ok(!/codeFromTxn|license_preview_code|SECRET\s*=/.test(s), `${f} 仍含舊算法`);
    assert.ok(!/importKey\(\s*"pkcs8"|\.sign\(/.test(s), `${f} 含簽發程式（簽發只能在伺服端）`);
  }
});

test("跨語言：Node 簽發 → Rust 驗證", async (t) => {
  const hasCargo = spawnSync("cargo", ["--version"]).status === 0;
  if (!hasCargo) return t.skip("未安裝 cargo");
  const a = await fresh();
  const kr = keyring([["kx", a.publicKey]]);
  const ok = await issueLicense(a.key, { kid: "kx", order: "ORDERXLANG01" });
  const revoked = await issueLicense(a.key, { kid: "kx", order: "ORDERXLANG02" });
  kr.revokedLicenseIds.push(revoked.claims.lid);
  const parts = ok.token.split(".");
  const tampered = `${parts[0]}.${b64url(new TextEncoder().encode(JSON.stringify({ ...ok.claims, ord: "EVIL0000" })))}.${parts[2]}`;
  const dir = mkdtempSync(join(tmpdir(), "atlas-fixture-"));
  const fx = join(dir, "fixture.json");
  try {
    writeFileSync(fx, JSON.stringify({ keyring: kr, token: ok.token, lid: ok.claims.lid, tampered, revokedToken: revoked.token }));
    execFileSync("cargo", ["test", "--quiet", "node_issued_fixture_verifies"], {
      cwd: join(root, "src-tauri/atlas-license"),
      env: { ...process.env, ATLAS_LICENSE_FIXTURE: fx },
      stdio: "pipe",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
