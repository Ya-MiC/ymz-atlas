/**
 * 星圖 Atlas 授權碼「簽發」核心（Ed25519，WebCrypto）。
 * 只在伺服端使用：Cloudflare Worker（私鑰放 Worker secret）或本人本機離線腳本（私鑰從環境變數讀）。
 * 絕不打包進前端、不放進 website/。驗證邏輯在 src/license-verify.ts 與 src-tauri/atlas-license。
 *
 * 私鑰格式：PKCS#8 DER 的 base64url（Ed25519 PKCS#8 固定 48 位元組）。
 */

export const TOKEN_PREFIX = "ATLAS2.";
export const PRODUCT = "ymz-atlas";

const subtle = globalThis.crypto.subtle;

export function b64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlToBytes(s) {
  const clean = s.trim();
  if (!/^[A-Za-z0-9_\-+/=]+$/.test(clean)) throw new Error("私鑰不是 base64/base64url");
  const std = clean.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const bin = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function normalizeOrder(input) {
  const o = String(input ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (o.length < 6 || o.length > 64) throw new Error("訂單號需為 6–64 位英數（可含 - _）");
  return o;
}

export function newLicenseId() {
  return b64url(globalThis.crypto.getRandomValues(new Uint8Array(12)));
}

export async function importSigningKey(pkcs8B64url) {
  return subtle.importKey("pkcs8", b64urlToBytes(pkcs8B64url), { name: "Ed25519" }, false, ["sign"]);
}

/** 產生新密鑰對（只回傳；呼叫端決定私鑰寫去哪，絕不寫進倉庫） */
export async function generateKeyPair() {
  const kp = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pkcs8 = new Uint8Array(await subtle.exportKey("pkcs8", kp.privateKey));
  const raw = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  return { privateKeyPkcs8: b64url(pkcs8), publicKey: b64url(raw) };
}

/** 從 PKCS#8 私鑰推出 base64url 公鑰（用來核對 kid 與公鑰環一致） */
export async function publicKeyFromPrivate(pkcs8B64url) {
  const k = await subtle.importKey("pkcs8", b64urlToBytes(pkcs8B64url), { name: "Ed25519" }, true, ["sign"]);
  const jwk = await subtle.exportKey("jwk", k);
  return jwk.x; // JWK 的 x 就是 base64url 公鑰
}

/**
 * 簽發授權碼。
 * @param {CryptoKey} signingKey  importSigningKey() 的結果
 * @param {{kid:string, order:string, lid?:string, iat?:number}} opts
 */
export async function issueLicense(signingKey, { kid, order, lid, iat }) {
  if (!kid || !/^[A-Za-z0-9._-]{1,64}$/.test(kid)) throw new Error("kid 不合法");
  const claims = {
    v: 1,
    kid,
    prod: PRODUCT,
    lid: lid || newLicenseId(),
    ord: normalizeOrder(order),
    iat: iat ?? Math.floor(Date.now() / 1000),
  };
  const payloadB64 = b64url(new TextEncoder().encode(JSON.stringify(claims)));
  const msg = TOKEN_PREFIX + payloadB64;
  const sig = new Uint8Array(await subtle.sign({ name: "Ed25519" }, signingKey, new TextEncoder().encode(msg)));
  return { token: `${msg}.${b64url(sig)}`, claims };
}
