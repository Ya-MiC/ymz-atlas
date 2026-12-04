#!/usr/bin/env node
/**
 * 產生新的 Ed25519 簽名密鑰對（本人本機執行一次；輪換時再執行）。
 *
 *   node scripts/license-keygen.mjs --kid 2026-12-a --out D:\secure\atlas-2026-12-a.pem
 *
 * - 私鑰（PKCS#8 PEM，與 ymzz-bead-atlas PR-D 相同格式）只寫到 --out 指定的檔案，該路徑必須在倉庫目錄之外；檔案已存在時拒絕覆蓋。
 * - 終端只輸出公鑰與要加進 src/license-keyring.json 的條目；絕不輸出私鑰。
 * - 之後把私鑰放進 Cloudflare Worker secret：
 *     npx wrangler secret put LICENSE_ED25519_PRIVATE_KEY < D:\secure\atlas-2026-12-a.pem
 *   （PowerShell：Get-Content -Raw D:\secure\atlas-2026-12-a.pem | npx wrangler secret put LICENSE_ED25519_PRIVATE_KEY）
 */
import { writeFileSync, existsSync, chmodSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPair } from "./license-core.mjs";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const get = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const kid = get("--kid");
const out = get("--out");
if (!kid || !out || !/^[A-Za-z0-9._-]{1,64}$/.test(kid)) {
  console.error("用法: node scripts/license-keygen.mjs --kid <例如 2026-12-a> --out <倉庫外的私鑰檔路徑>");
  process.exit(2);
}
const abs = resolve(out);
const rel = relative(repoRoot, abs);
if (!rel.startsWith("..") && !isAbsolute(rel)) {
  console.error("✗ 私鑰檔不得放在倉庫目錄內");
  process.exit(1);
}
if (existsSync(abs)) {
  console.error("✗ 目標檔已存在，拒絕覆蓋");
  process.exit(1);
}
if (kid.startsWith("sandbox-")) console.error("注意：sandbox- 公鑰永遠不要加進隨應用發佈的公鑰環");
const { privateKeyPem, publicKey } = await generateKeyPair();
writeFileSync(abs, privateKeyPem, { mode: 0o600, flag: "wx" });
try {
  chmodSync(abs, 0o600);
} catch {
  /* Windows 上 chmod 只部分有效；請自行把檔案放在只有你能讀的位置 */
}
const entry = { kid, alg: "Ed25519", publicKey, status: "active", addedAt: new Date().toISOString().slice(0, 10) };
console.error(`✓ 私鑰已寫入 ${abs}（未輸出到終端）`);
console.error("把下面這段加進 src/license-keyring.json 的 keys 陣列（只含公鑰，可公開）：");
console.log(JSON.stringify(entry, null, 2));
