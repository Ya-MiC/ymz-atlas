/**
 * 星圖 Atlas 授權碼驗證（Ed25519，只用公鑰）。
 * 與 src-tauri/atlas-license/src/lib.rs 同一格式與規則；本檔無 import，可直接被 Node 測試載入。
 *
 * 授權碼：ATLAS2.<payload base64url>.<signature base64url>
 * 簽名內容：ASCII 位元組 "ATLAS2.<payload base64url>"
 * 舊版 ATLAS-XXXX-… 對稱兌換碼一律作廢。
 */

export const TOKEN_PREFIX = "ATLAS2.";
export const PRODUCT = "ymz-atlas";
export const KEYRING_SCHEMA = "ymz.atlas.license-keyring/1";
/** 沙箱簽發的 kid 前綴（與 ymzz-bead-atlas PR-D Worker 一致）；沙箱授權碼在正式版無效 */
export const SANDBOX_KID_PREFIX = "sandbox-";

export type KeyEntry = {
  kid: string;
  alg: "Ed25519" | string;
  publicKey: string;
  status: "active" | "retired" | "revoked" | string;
  addedAt?: string;
};

export type Keyring = {
  schema: string;
  product: string;
  keys: KeyEntry[];
  revokedKids: string[];
  revokedLicenseIds: string[];
};

export type Claims = {
  v: number;
  kid: string;
  prod: string;
  lid: string;
  ord: string;
  iat: number;
  /** 只出現在沙箱簽發的授權碼 */
  env?: "sandbox";
};

export type LicenseErrorCode =
  | "legacy"
  | "malformed"
  | "no-keys"
  | "unknown-kid"
  | "revoked-kid"
  | "revoked-license"
  | "sandbox-license"
  | "wrong-product"
  | "unsupported-version"
  | "bad-signature"
  | "no-ed25519";

export class LicenseError extends Error {
  code: LicenseErrorCode;
  constructor(code: LicenseErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "LicenseError";
  }
}

export const LEGACY_VOID_MESSAGE =
  "舊版 ATLAS- 兌換碼已全部作廢（舊密鑰已公開、可被偽造）。已付款用戶請憑付款收據申請新授權碼。";

export function isLegacyCode(input: string): boolean {
  return input.trim().toUpperCase().startsWith("ATLAS-");
}

export function b64urlDecode(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("not base64url");
  const pad = s.length % 4 === 2 ? "==" : s.length % 4 === 3 ? "=" : s.length % 4 === 0 ? "" : null;
  if (pad === null) throw new Error("bad base64url length");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function malformed(why: string): LicenseError {
  return new LicenseError("malformed", `授權碼格式不對：${why}`);
}

export async function verifyLicense(keyring: Keyring, tokenRaw: string): Promise<Claims> {
  const token = tokenRaw.replace(/\s+/g, "");
  if (isLegacyCode(token)) throw new LicenseError("legacy", LEGACY_VOID_MESSAGE);
  if (!token.startsWith(TOKEN_PREFIX)) throw malformed("應以 ATLAS2. 開頭");
  const parts = token.slice(TOKEN_PREFIX.length).split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw malformed("段數不對");
  const [payloadB64, sigB64] = parts;
  let payload: Uint8Array, sig: Uint8Array;
  try {
    payload = b64urlDecode(payloadB64);
  } catch {
    throw malformed("payload 不是 base64url");
  }
  try {
    sig = b64urlDecode(sigB64);
  } catch {
    throw malformed("簽名不是 base64url");
  }
  if (sig.length !== 64) throw malformed("簽名長度不對");
  let claims: Claims;
  try {
    claims = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    throw malformed("payload 不是有效 JSON");
  }
  if (
    !claims ||
    typeof claims.kid !== "string" ||
    typeof claims.lid !== "string" ||
    typeof claims.prod !== "string" ||
    typeof claims.ord !== "string" ||
    typeof claims.iat !== "number"
  ) {
    throw malformed("欄位缺失");
  }
  if (claims.v !== 1) throw new LicenseError("unsupported-version", "授權碼版本不受支援，請更新軟體");
  if (!keyring.keys || keyring.keys.length === 0) {
    throw new LicenseError("no-keys", "此版本尚未配置簽名公鑰，暫時無法啟用");
  }
  if ((keyring.revokedKids || []).includes(claims.kid)) {
    throw new LicenseError("revoked-kid", `授權碼的簽名鑰匙（${claims.kid}）已被撤銷，請申請重簽`);
  }
  const entry = keyring.keys.find((k) => k.kid === claims.kid);
  if (!entry) {
    throw new LicenseError("unknown-kid", `授權碼的簽名鑰匙（${claims.kid}）不在本版本的公鑰環中，請更新軟體`);
  }
  if (entry.status === "revoked") {
    throw new LicenseError("revoked-kid", `授權碼的簽名鑰匙（${claims.kid}）已被撤銷，請申請重簽`);
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new LicenseError("no-ed25519", "此環境不支援 WebCrypto");
  let key: CryptoKey;
  try {
    key = await subtle.importKey("raw", b64urlDecode(entry.publicKey) as BufferSource, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    throw new LicenseError("no-ed25519", "此瀏覽器不支援 Ed25519 驗證，請改用桌面版或更新瀏覽器");
  }
  const signed = new TextEncoder().encode(TOKEN_PREFIX + payloadB64);
  const ok = await subtle.verify({ name: "Ed25519" }, key, sig as BufferSource, signed as BufferSource);
  if (!ok) throw new LicenseError("bad-signature", "授權碼簽名無效");
  if (claims.prod !== PRODUCT) throw new LicenseError("wrong-product", "此授權碼不屬於星圖 Atlas");
  if ((keyring.revokedLicenseIds || []).includes(claims.lid)) {
    throw new LicenseError("revoked-license", "此授權碼已被撤銷");
  }
  if (claims.env === "sandbox" || claims.kid.startsWith(SANDBOX_KID_PREFIX)) {
    throw new LicenseError("sandbox-license", "這是沙箱測試授權碼，正式版不接受");
  }
  return claims;
}
