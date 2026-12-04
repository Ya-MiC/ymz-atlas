#!/usr/bin/env node
/**
 * 本機離線簽發星圖 Atlas 授權碼（Ed25519）。只給持有私鑰的本人使用；正式自動簽發由 Cloudflare Worker 做。
 *
 * 用法（PowerShell）：
 *   $env:ATLAS_LICENSE_KID = "2026-12-a"
 *   $env:ATLAS_LICENSE_SIGNING_KEY_FILE = "D:\secure\atlas-2026-12-a.pem"   # 或設 ATLAS_LICENSE_SIGNING_KEY
 *   node scripts/gen-license.mjs <訂單號>
 *
 * - 私鑰只從環境變數或倉庫以外的檔案讀取，不接受命令列參數（避免進 shell 歷史），也絕不輸出。
 * - 簽發後立即用倉庫內的公鑰環（src/license-keyring.json）驗證，kid 或公鑰不一致就拒絕輸出。
 * - 舊版對稱密鑰算法已移除；舊 ATLAS- 兌換碼全部作廢，見 docs/LEGACY-CODES-VOID.md。
 */
import { readFileSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { importSigningKey, issueLicense, publicKeyFromPrivate } from "./license-core.mjs";
import { verifyLicense } from "../src/license-verify.ts";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

function die(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

function loadPrivateKey() {
  const file = process.env.ATLAS_LICENSE_SIGNING_KEY_FILE;
  if (file) {
    const abs = resolve(file);
    const rel = relative(repoRoot, abs);
    if (!rel.startsWith("..") && !isAbsolute(rel)) die("私鑰檔不得放在倉庫目錄內");
    return readFileSync(abs, "utf8").trim();
  }
  const env = process.env.ATLAS_LICENSE_SIGNING_KEY;
  if (env) return env.trim();
  die("請設定 ATLAS_LICENSE_SIGNING_KEY_FILE（建議）或 ATLAS_LICENSE_SIGNING_KEY");
}

const args = process.argv.slice(2);
if (args.length !== 1 || args[0].startsWith("-")) {
  console.error("用法: node scripts/gen-license.mjs <訂單號>   （私鑰與 kid 從環境變數讀，見檔頭說明）");
  process.exit(2);
}
const kid = process.env.ATLAS_LICENSE_KID || die("請設定 ATLAS_LICENSE_KID");
const keyring = JSON.parse(readFileSync(resolve(repoRoot, "src/license-keyring.json"), "utf8"));
const entry = keyring.keys.find((k) => k.kid === kid);
if (!entry) die(`公鑰環中沒有 kid=${kid}，請先把公鑰加進 src/license-keyring.json 並發版`);
if (kid.startsWith("sandbox-")) die("sandbox- kid 不得用於正式簽發");
if (entry.status !== "active") die(`kid=${kid} 狀態為 ${entry.status}，不可再用於簽發`);
if ((keyring.revokedKids || []).includes(kid)) die(`kid=${kid} 已在撤銷清單中`);

const pkcs8 = loadPrivateKey();
let pub;
try {
  pub = await publicKeyFromPrivate(pkcs8);
} catch {
  die("私鑰無法解析（需要 Ed25519 PKCS#8 PEM 或 base64url）");
}
if (pub !== entry.publicKey) die(`私鑰與公鑰環中 kid=${kid} 的公鑰不匹配`);

const key = await importSigningKey(pkcs8);
const { token, claims } = await issueLicense(key, { kid, order: args[0] });
await verifyLicense(keyring, token); // 自檢：用應用同一套驗證
console.error(`✓ 已簽發 kid=${claims.kid} lid=${claims.lid} ord=${claims.ord}`);
console.log(token);
