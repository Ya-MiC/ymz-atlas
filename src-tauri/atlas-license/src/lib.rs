//! 星圖 Atlas 授權碼驗證（Ed25519）。
//!
//! - 應用只內嵌**公鑰環**（`src/license-keyring.json`），沒有任何私鑰。
//! - 簽發只在伺服端（Cloudflare Worker secret）或本人本機離線腳本進行，見 `docs/KEY-ROTATION.md`。
//! - 授權碼格式：`ATLAS2.<payload base64url>.<signature base64url>`，
//!   簽名內容為 ASCII 位元組 `ATLAS2.<payload base64url>`（含前綴，作為領域分隔）。
//! - 舊版 `ATLAS-XXXX-…` 兌換碼由已公開的對稱密鑰算出，一律作廢。

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use std::fmt;

pub const TOKEN_PREFIX: &str = "ATLAS2.";
pub const PRODUCT: &str = "ymz-atlas";
pub const KEYRING_SCHEMA: &str = "ymz.atlas.license-keyring/1";
/// 沙箱簽發的 kid 前綴（與 ymzz-bead-atlas PR-D 的 Worker 約定一致）；沙箱授權碼在正式版一律無效
pub const SANDBOX_KID_PREFIX: &str = "sandbox-";

/// 隨應用發佈的公鑰環（只含公鑰）。
pub const EMBEDDED_KEYRING_JSON: &str = include_str!("../../../src/license-keyring.json");

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeyEntry {
    pub kid: String,
    pub alg: String,
    /// 32 位元組 Ed25519 公鑰的 base64url（無填充）
    pub public_key: String,
    /// "active" | "retired" | "revoked"
    pub status: String,
    #[serde(default)]
    pub added_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Keyring {
    pub schema: String,
    pub product: String,
    #[serde(default)]
    pub keys: Vec<KeyEntry>,
    #[serde(default)]
    pub revoked_kids: Vec<String>,
    #[serde(default)]
    pub revoked_license_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct Claims {
    pub v: u32,
    pub kid: String,
    pub prod: String,
    pub lid: String,
    pub ord: String,
    pub iat: u64,
    /// 只出現在沙箱簽發的授權碼：`"sandbox"`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LicenseError {
    /// 舊版 ATLAS-XXXX 兌換碼（對稱密鑰已公開，全部作廢）
    LegacyCode,
    Malformed(&'static str),
    NoKeys,
    UnknownKid(String),
    RevokedKid(String),
    RevokedLicense,
    SandboxLicense,
    WrongProduct,
    UnsupportedVersion,
    BadSignature,
    BadKeyring(String),
}

impl fmt::Display for LicenseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LicenseError::LegacyCode => write!(
                f,
                "舊版 ATLAS- 兌換碼已全部作廢（舊密鑰已公開、可被偽造）。已付款用戶請憑付款收據申請新授權碼，見 docs/LEGACY-CODES-VOID.md"
            ),
            LicenseError::Malformed(why) => write!(f, "授權碼格式不對：{why}"),
            LicenseError::NoKeys => write!(f, "此版本尚未配置簽名公鑰，暫時無法啟用"),
            LicenseError::UnknownKid(k) => write!(f, "授權碼的簽名鑰匙（{k}）不在本版本的公鑰環中，請更新軟體"),
            LicenseError::RevokedKid(k) => write!(f, "授權碼的簽名鑰匙（{k}）已被撤銷，請申請重簽"),
            LicenseError::RevokedLicense => write!(f, "此授權碼已被撤銷"),
            LicenseError::SandboxLicense => write!(f, "這是沙箱測試授權碼，正式版不接受"),
            LicenseError::WrongProduct => write!(f, "此授權碼不屬於星圖 Atlas"),
            LicenseError::UnsupportedVersion => write!(f, "授權碼版本不受支援，請更新軟體"),
            LicenseError::BadSignature => write!(f, "授權碼簽名無效"),
            LicenseError::BadKeyring(e) => write!(f, "內嵌公鑰環無效：{e}"),
        }
    }
}

impl std::error::Error for LicenseError {}

pub fn parse_keyring(json: &str) -> Result<Keyring, LicenseError> {
    let kr: Keyring = serde_json::from_str(json).map_err(|e| LicenseError::BadKeyring(e.to_string()))?;
    if kr.schema != KEYRING_SCHEMA {
        return Err(LicenseError::BadKeyring(format!("schema 應為 {KEYRING_SCHEMA}")));
    }
    if kr.product != PRODUCT {
        return Err(LicenseError::BadKeyring("product 不符".into()));
    }
    for k in &kr.keys {
        if k.alg != "Ed25519" {
            return Err(LicenseError::BadKeyring(format!("{} 的 alg 必須是 Ed25519", k.kid)));
        }
        decode_public_key(&k.public_key).map_err(|_| LicenseError::BadKeyring(format!("{} 的公鑰無效", k.kid)))?;
    }
    Ok(kr)
}

pub fn embedded_keyring() -> Result<Keyring, LicenseError> {
    parse_keyring(EMBEDDED_KEYRING_JSON)
}

/// 舊版對稱兌換碼一律視為作廢。
pub fn is_legacy_code(input: &str) -> bool {
    input.trim().to_ascii_uppercase().starts_with("ATLAS-")
}

fn decode_public_key(b64: &str) -> Result<VerifyingKey, ()> {
    let raw = URL_SAFE_NO_PAD.decode(b64.trim()).map_err(|_| ())?;
    let arr: [u8; 32] = raw.try_into().map_err(|_| ())?;
    VerifyingKey::from_bytes(&arr).map_err(|_| ())
}

/// 驗證授權碼。只用公鑰，離線完成。
pub fn verify(keyring: &Keyring, token: &str) -> Result<Claims, LicenseError> {
    let token: String = token.chars().filter(|c| !c.is_whitespace()).collect();
    if is_legacy_code(&token) {
        return Err(LicenseError::LegacyCode);
    }
    let rest = token
        .strip_prefix(TOKEN_PREFIX)
        .ok_or(LicenseError::Malformed("應以 ATLAS2. 開頭"))?;
    let mut parts = rest.split('.');
    let (payload_b64, sig_b64) = match (parts.next(), parts.next(), parts.next()) {
        (Some(p), Some(s), None) if !p.is_empty() && !s.is_empty() => (p, s),
        _ => return Err(LicenseError::Malformed("段數不對")),
    };
    let payload = URL_SAFE_NO_PAD
        .decode(payload_b64)
        .map_err(|_| LicenseError::Malformed("payload 不是 base64url"))?;
    let sig_raw = URL_SAFE_NO_PAD
        .decode(sig_b64)
        .map_err(|_| LicenseError::Malformed("簽名不是 base64url"))?;
    let sig_arr: [u8; 64] = sig_raw
        .try_into()
        .map_err(|_| LicenseError::Malformed("簽名長度不對"))?;
    let claims: Claims =
        serde_json::from_slice(&payload).map_err(|_| LicenseError::Malformed("payload 不是有效 JSON"))?;

    if claims.v != 1 {
        return Err(LicenseError::UnsupportedVersion);
    }
    if keyring.keys.is_empty() {
        return Err(LicenseError::NoKeys);
    }
    if keyring.revoked_kids.iter().any(|k| k == &claims.kid) {
        return Err(LicenseError::RevokedKid(claims.kid));
    }
    let entry = keyring
        .keys
        .iter()
        .find(|k| k.kid == claims.kid)
        .ok_or_else(|| LicenseError::UnknownKid(claims.kid.clone()))?;
    if entry.status == "revoked" {
        return Err(LicenseError::RevokedKid(claims.kid));
    }
    let vk = decode_public_key(&entry.public_key)
        .map_err(|_| LicenseError::BadKeyring(format!("{} 的公鑰無效", entry.kid)))?;
    let signed = format!("{TOKEN_PREFIX}{payload_b64}");
    vk.verify_strict(signed.as_bytes(), &Signature::from_bytes(&sig_arr))
        .map_err(|_| LicenseError::BadSignature)?;

    // 以下檢查放在驗簽之後，避免對未驗證資料做業務判斷
    if claims.prod != PRODUCT {
        return Err(LicenseError::WrongProduct);
    }
    if keyring.revoked_license_ids.iter().any(|l| l == &claims.lid) {
        return Err(LicenseError::RevokedLicense);
    }
    if claims.env.as_deref() == Some("sandbox") || claims.kid.starts_with(SANDBOX_KID_PREFIX) {
        return Err(LicenseError::SandboxLicense);
    }
    Ok(claims)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    /// 測試用密鑰對：每次執行時隨機產生，只存在記憶體，不寫檔、不輸出。
    fn ephemeral() -> SigningKey {
        let mut seed = [0u8; 32];
        getrandom::getrandom(&mut seed).unwrap();
        SigningKey::from_bytes(&seed)
    }

    fn pubkey_b64(sk: &SigningKey) -> String {
        URL_SAFE_NO_PAD.encode(sk.verifying_key().to_bytes())
    }

    fn keyring(entries: Vec<(&str, &SigningKey, &str)>) -> Keyring {
        Keyring {
            schema: KEYRING_SCHEMA.into(),
            product: PRODUCT.into(),
            keys: entries
                .into_iter()
                .map(|(kid, sk, status)| KeyEntry {
                    kid: kid.into(),
                    alg: "Ed25519".into(),
                    public_key: pubkey_b64(sk),
                    status: status.into(),
                    added_at: None,
                })
                .collect(),
            revoked_kids: vec![],
            revoked_license_ids: vec![],
        }
    }

    fn sign(sk: &SigningKey, claims_json: &str) -> String {
        let p = URL_SAFE_NO_PAD.encode(claims_json.as_bytes());
        let msg = format!("{TOKEN_PREFIX}{p}");
        let sig = sk.sign(msg.as_bytes());
        format!("{msg}.{}", URL_SAFE_NO_PAD.encode(sig.to_bytes()))
    }

    fn claims(kid: &str, lid: &str) -> String {
        format!(r#"{{"v":1,"kid":"{kid}","prod":"ymz-atlas","lid":"{lid}","ord":"TESTORDER123456","iat":1764800000}}"#)
    }

    #[test]
    fn valid_token_verifies() {
        let sk = ephemeral();
        let kr = keyring(vec![("k1", &sk, "active")]);
        let c = verify(&kr, &sign(&sk, &claims("k1", "L1"))).unwrap();
        assert_eq!(c.kid, "k1");
        assert_eq!(c.lid, "L1");
    }

    #[test]
    fn whitespace_and_newlines_tolerated() {
        let sk = ephemeral();
        let kr = keyring(vec![("k1", &sk, "active")]);
        let t = sign(&sk, &claims("k1", "L1"));
        let (a, b) = t.split_at(20);
        assert!(verify(&kr, &format!("  {a}\n{b} \n")).is_ok());
    }

    #[test]
    fn tampered_payload_fails() {
        let sk = ephemeral();
        let kr = keyring(vec![("k1", &sk, "active")]);
        let t = sign(&sk, &claims("k1", "L1"));
        let parts: Vec<&str> = t.split('.').collect();
        let forged = URL_SAFE_NO_PAD.encode(claims("k1", "L2").as_bytes());
        let bad = format!("ATLAS2.{forged}.{}", parts[2]);
        assert_eq!(verify(&kr, &bad), Err(LicenseError::BadSignature));
    }

    #[test]
    fn wrong_key_fails() {
        let sk = ephemeral();
        let other = ephemeral();
        let kr = keyring(vec![("k1", &other, "active")]);
        assert_eq!(verify(&kr, &sign(&sk, &claims("k1", "L1"))), Err(LicenseError::BadSignature));
    }

    #[test]
    fn unknown_kid_fails() {
        let sk = ephemeral();
        let kr = keyring(vec![("k1", &sk, "active")]);
        assert_eq!(
            verify(&kr, &sign(&sk, &claims("k9", "L1"))),
            Err(LicenseError::UnknownKid("k9".into()))
        );
    }

    #[test]
    fn multi_key_selects_by_kid() {
        let a = ephemeral();
        let b = ephemeral();
        let kr = keyring(vec![("ka", &a, "retired"), ("kb", &b, "active")]);
        assert!(verify(&kr, &sign(&a, &claims("ka", "L1"))).is_ok());
        assert!(verify(&kr, &sign(&b, &claims("kb", "L2"))).is_ok());
        // 用 a 的私鑰冒充 kb
        assert_eq!(verify(&kr, &sign(&a, &claims("kb", "L3"))), Err(LicenseError::BadSignature));
    }

    #[test]
    fn revoked_kid_fails_list_and_status() {
        let a = ephemeral();
        let mut kr = keyring(vec![("ka", &a, "active")]);
        kr.revoked_kids.push("ka".into());
        assert_eq!(verify(&kr, &sign(&a, &claims("ka", "L1"))), Err(LicenseError::RevokedKid("ka".into())));
        let kr2 = keyring(vec![("ka", &a, "revoked")]);
        assert_eq!(verify(&kr2, &sign(&a, &claims("ka", "L1"))), Err(LicenseError::RevokedKid("ka".into())));
    }

    #[test]
    fn revoked_license_id_fails() {
        let a = ephemeral();
        let mut kr = keyring(vec![("ka", &a, "active")]);
        kr.revoked_license_ids.push("L1".into());
        assert_eq!(verify(&kr, &sign(&a, &claims("ka", "L1"))), Err(LicenseError::RevokedLicense));
        assert!(verify(&kr, &sign(&a, &claims("ka", "L2"))).is_ok());
    }

    #[test]
    fn wrong_product_fails() {
        let a = ephemeral();
        let kr = keyring(vec![("ka", &a, "active")]);
        let c = r#"{"v":1,"kid":"ka","prod":"other","lid":"L1","ord":"X","iat":1}"#;
        assert_eq!(verify(&kr, &sign(&a, c)), Err(LicenseError::WrongProduct));
    }

    #[test]
    fn sandbox_tokens_rejected() {
        let a = ephemeral();
        let kr = keyring(vec![("sandbox-2026-12-a", &a, "active"), ("ka", &a, "active")]);
        assert_eq!(
            verify(&kr, &sign(&a, &claims("sandbox-2026-12-a", "L1"))),
            Err(LicenseError::SandboxLicense)
        );
        let c = r#"{"v":1,"kid":"ka","prod":"ymz-atlas","lid":"L2","ord":"X","iat":1,"env":"sandbox"}"#;
        assert_eq!(verify(&kr, &sign(&a, c)), Err(LicenseError::SandboxLicense));
    }

    #[test]
    fn bead_prefix_and_product_rejected() {
        // PR-D（ymzz-bead-atlas）同一信封但前綴 BEAD1. / prod ymzz-bead-atlas，不得在 Atlas 通過
        let a = ephemeral();
        let kr = keyring(vec![("ka", &a, "active")]);
        let c = r#"{"v":1,"kid":"ka","prod":"ymzz-bead-atlas","lid":"L1","ord":"X","iat":1}"#;
        let p = URL_SAFE_NO_PAD.encode(c.as_bytes());
        let msg = format!("BEAD1.{p}");
        let sig = a.sign(msg.as_bytes());
        let bead = format!("{msg}.{}", URL_SAFE_NO_PAD.encode(sig.to_bytes()));
        assert!(matches!(verify(&kr, &bead), Err(LicenseError::Malformed(_))));
        let swapped = format!("ATLAS2.{p}.{}", URL_SAFE_NO_PAD.encode(sig.to_bytes()));
        assert_eq!(verify(&kr, &swapped), Err(LicenseError::BadSignature));
        assert_eq!(verify(&kr, &sign(&a, c)), Err(LicenseError::WrongProduct));
    }

    #[test]
    fn legacy_codes_are_void() {
        let a = ephemeral();
        let kr = keyring(vec![("ka", &a, "active")]);
        assert_eq!(verify(&kr, "ATLAS-ABCD-EF01-2345-6789-ABCD"), Err(LicenseError::LegacyCode));
        assert_eq!(verify(&kr, " atlas-abcd-ef01 "), Err(LicenseError::LegacyCode));
    }

    #[test]
    fn malformed_inputs_fail() {
        let a = ephemeral();
        let kr = keyring(vec![("ka", &a, "active")]);
        for t in ["", "ATLAS2.", "ATLAS2.abc", "ATLAS2.a.b.c", "ATLAS2.!!!.AAAA", "hello"] {
            assert!(matches!(verify(&kr, t), Err(LicenseError::Malformed(_))), "{t}");
        }
    }

    #[test]
    fn empty_keyring_rejects() {
        let a = ephemeral();
        let kr = keyring(vec![]);
        assert_eq!(verify(&kr, &sign(&a, &claims("ka", "L1"))), Err(LicenseError::NoKeys));
    }

    #[test]
    fn embedded_keyring_is_valid_and_has_no_private_material() {
        let kr = embedded_keyring().expect("embedded keyring parses");
        assert!(kr.revoked_kids.iter().any(|k| k == "legacy-sha256-v1"));
        let lower = EMBEDDED_KEYRING_JSON.to_ascii_lowercase();
        assert!(!lower.contains("private"));
        assert!(!lower.contains("secret"));
        // Ed25519 PKCS#8 私鑰的 base64 固定前綴
        assert!(!EMBEDDED_KEYRING_JSON.contains("MC4CAQAwBQYDK2Vw"));
    }

    /// 跨語言互通：由 Node 簽發腳本（scripts/license-core.mjs）用臨時密鑰產生的夾具。
    /// 只在設定 ATLAS_LICENSE_FIXTURE 時執行（tests/license.test.mjs 會設定）。
    #[test]
    fn node_issued_fixture_verifies() {
        let Ok(path) = std::env::var("ATLAS_LICENSE_FIXTURE") else { return };
        let raw = std::fs::read_to_string(path).unwrap();
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
        let kr = parse_keyring(&v["keyring"].to_string()).unwrap();
        let c = verify(&kr, v["token"].as_str().unwrap()).unwrap();
        assert_eq!(c.lid, v["lid"].as_str().unwrap());
        assert_eq!(verify(&kr, v["tampered"].as_str().unwrap()), Err(LicenseError::BadSignature));
        assert_eq!(
            verify(&kr, v["revokedToken"].as_str().unwrap()),
            Err(LicenseError::RevokedLicense)
        );
    }
}
