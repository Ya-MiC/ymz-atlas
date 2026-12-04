#!/usr/bin/env node
/**
 * 產生新的 Ed25519 簽名密鑰對（本人本機執行一次；輪換時再執行）。
 *
 *   node scripts/license-keygen.mjs --kid 2026-12-a --out D:\secure\atlas-2026-12-a.key
 *
 * - 私鑰（PKCS#8 base64url）只寫到 --out 指定的檔案，該路徑必須在倉庫目錄之外；檔案已存在時拒絕覆蓋。
 * - 終端只輸出公鑰與要加進 src/license-keyring.json 的條目；絕不輸出私鑰。
 * - 之後把私鑰放進 Cloudflare Worker secret：
 *     npx wrangler secret put ATLAS_LICENSE_SIGNING_KEY < D:\secure\atlas-2026-12-a.key
 *   （PowerShell 用：Get-Content D:\secure\atlas-2026-12-a.key | npx wrangler secret put ATLAS_LICENSE_SIGNING_KEY）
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
const { privateKeyPkcs8, publicKey } = await generateKeyPair();
writeFileSync(abs, privateKeyPkcs8 + "\n", { mode: 0o600, flag: "wx" });
try {
  chmodSync(abs, 0o600);
} catch {
  /* Windows 上 chmod 只部分有效；請自行把檔案放在只有你能讀的位置 */
}
const entry = { kid, alg: "Ed25519", publicKey, status: "active", addedAt: new Date().toISOString().slice(0, 10) };
console.error(`✓ 私鑰已寫入 ${abs}（未輸出到終端）`);
console.error("把下面這段加進 src/license-keyring.json 的 keys 陣列（只含公鑰，可公開）：");
console.log(JSON.stringify(entry, null, 2));
