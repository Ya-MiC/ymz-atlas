/** 網頁模式（非 Tauri）下的授權狀態；桌面版由 Rust 端驗證（src-tauri/atlas-license）。 */
import keyringJson from "./license-keyring.json";
import { isLegacyCode, LEGACY_VOID_MESSAGE, verifyLicense, type Keyring } from "./license-verify";

export const keyring = keyringJson as Keyring;

const LS_KEY = "ymz-atlas-license-v2";
/** 舊版對稱兌換碼的紀錄：一律作廢，只用來提示用戶 */
const LEGACY_LS_KEY = "ymz-atlas-license";

export type LicenseRecord = {
  activatedAt: number;
  source: "ed25519";
  kid: string;
  lid: string;
  orderHint: string;
  token: string;
};

export type LicenseStatus = { licensed: boolean; record?: LicenseRecord; notice?: string };

function orderHint(ord: string): string {
  return ord.length <= 8 ? ord : `${ord.slice(0, 4)}…${ord.slice(-4)}`;
}

export async function loadLocalLicense(): Promise<LicenseStatus> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LS_KEY);
  } catch {
    raw = null;
  }
  if (raw) {
    try {
      const rec = JSON.parse(raw) as LicenseRecord;
      await verifyLicense(keyring, rec.token);
      return { licensed: true, record: rec };
    } catch (e: any) {
      return { licensed: false, notice: `已保存的授權碼不再有效：${e?.message || e}` };
    }
  }
  try {
    if (localStorage.getItem(LEGACY_LS_KEY)) return { licensed: false, notice: LEGACY_VOID_MESSAGE };
  } catch {
    /* ignore */
  }
  return { licensed: false };
}

export async function activateLocal(tokenRaw: string): Promise<LicenseRecord> {
  if (isLegacyCode(tokenRaw)) throw new Error(LEGACY_VOID_MESSAGE);
  const token = tokenRaw.replace(/\s+/g, "");
  const claims = await verifyLicense(keyring, token);
  const rec: LicenseRecord = {
    activatedAt: Date.now(),
    source: "ed25519",
    kid: claims.kid,
    lid: claims.lid,
    orderHint: orderHint(claims.ord),
    token,
  };
  localStorage.setItem(LS_KEY, JSON.stringify(rec));
  return rec;
}
