//! 桌面端授權：只用內嵌公鑰環離線驗證 Ed25519 授權碼（見 atlas-license crate）。
//! 舊版 ATLAS- 對稱兌換碼與舊 license.json 一律作廢。

use atlas_license::{embedded_keyring, is_legacy_code, verify, LicenseError};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseRecord {
    pub activated_at: u64,
    pub source: String,
    pub kid: String,
    pub lid: String,
    pub order_hint: String,
    pub token: String,
}

fn data_dir() -> PathBuf {
    let mut p = if let Ok(appdata) = std::env::var("APPDATA") {
        PathBuf::from(appdata)
    } else {
        PathBuf::from(".")
    };
    p.push("ymz-atlas");
    let _ = fs::create_dir_all(&p);
    p
}

/// v2 授權檔；舊版 license.json（對稱兌換碼）不再讀取為有效授權
fn license_path() -> PathBuf {
    data_dir().join("license-v2.json")
}

fn legacy_license_path() -> PathBuf {
    data_dir().join("license.json")
}

fn order_hint(ord: &str) -> String {
    let chars: Vec<char> = ord.chars().collect();
    if chars.len() <= 8 {
        return ord.to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}…{tail}")
}

fn check(token: &str) -> Result<atlas_license::Claims, String> {
    let kr = embedded_keyring().map_err(|e| e.to_string())?;
    verify(&kr, token).map_err(|e| e.to_string())
}

pub fn activate(token_raw: &str) -> Result<LicenseRecord, String> {
    if is_legacy_code(token_raw) {
        return Err(LicenseError::LegacyCode.to_string());
    }
    let token: String = token_raw.chars().filter(|c| !c.is_whitespace()).collect();
    let claims = check(&token)?;
    let rec = LicenseRecord {
        activated_at: crate::scanner::now_ms(),
        source: "ed25519".into(),
        kid: claims.kid,
        lid: claims.lid,
        order_hint: order_hint(&claims.ord),
        token,
    };
    save_license(&rec)?;
    Ok(rec)
}

pub fn save_license(rec: &LicenseRecord) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(rec).map_err(|e| e.to_string())?;
    fs::write(license_path(), raw).map_err(|e| e.to_string())
}

/// 讀取並**重新驗證**已保存的授權（公鑰環更新或撤銷後即時生效）
pub fn load_license() -> Result<Option<LicenseRecord>, String> {
    let Ok(raw) = fs::read_to_string(license_path()) else {
        if legacy_license_path().exists() {
            return Err(LicenseError::LegacyCode.to_string());
        }
        return Ok(None);
    };
    let rec: LicenseRecord = serde_json::from_str(&raw).map_err(|_| "已保存的授權檔損壞".to_string())?;
    check(&rec.token).map_err(|e| format!("已保存的授權碼不再有效：{e}"))?;
    Ok(Some(rec))
}

pub fn is_licensed() -> bool {
    matches!(load_license(), Ok(Some(_)))
}
