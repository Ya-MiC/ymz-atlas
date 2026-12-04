#!/usr/bin/env node
/**
 * 檢查倉庫追蹤檔與前端打包產物（dist/、website/）裡：
 * 1) 沒有已洩漏的舊對稱密鑰（以 SHA-256 比對，本檔不含密鑰本身）；
 * 2) 沒有 Ed25519 PKCS#8 私鑰或 PEM 私鑰。
 * 用法：node scripts/check-no-secrets.mjs [額外目錄...]
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
// 舊對稱密鑰（已公開、已作廢）的 SHA-256 與長度；只存雜湊，不存原文
const LEGACY_SHA256 = "ad5d6bbf0238943dd269b6df76d1a0568bd3f18688db58b852fc9930eb60a8ac";
const LEGACY_LEN = 40;
const PRIVATE_PATTERNS = [
  /MC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/_-]{20,}/, // Ed25519 PKCS#8 (base64/base64url)
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----\s*[A-Za-z0-9+/]{40,}/, // 帶內容的 PEM 私鑰
];

function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .map((f) => join(root, f));
}

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}

function containsLegacy(text) {
  for (let i = 0; i + LEGACY_LEN <= text.length; i++) {
    // 快速預篩：舊密鑰是 ASCII 小寫與點號組成
    const c = text.charCodeAt(i);
    if (c < 97 || c > 122) continue;
    const h = createHash("sha256").update(text.slice(i, i + LEGACY_LEN)).digest("hex");
    if (h === LEGACY_SHA256) return true;
  }
  return false;
}

const files = new Set([...trackedFiles(), ...walk(join(root, "dist")), ...process.argv.slice(2).flatMap((d) => walk(resolve(d)))]);
const bad = [];
for (const f of files) {
  if (!existsSync(f) || statSync(f).isDirectory()) continue;
  const buf = readFileSync(f);
  if (buf.includes(0)) continue; // 跳過二進位（圖示等）
  const text = buf.toString("utf8");
  if (containsLegacy(text)) bad.push(`${f}: 含已洩漏的舊對稱密鑰`);
  for (const re of PRIVATE_PATTERNS) if (re.test(text)) bad.push(`${f}: 疑似私鑰（${re.source.slice(0, 24)}…）`);
}
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}
console.log(`✓ 已檢查 ${files.size} 個檔案：無舊對稱密鑰、無私鑰`);
