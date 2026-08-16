use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use jsonwebtoken::errors::ErrorKind;
use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

const EXPECTED_ISSUER: &str = "https://api.zhenguo.ai";
const EXPECTED_AUDIENCE: &str = "maotouying-desktop";
const EXPECTED_PRODUCT: &str = "lawyer";
const CLOCK_SKEW_SECONDS: u64 = 60;
const MAX_LEASE_SECONDS: u64 = 24 * 60 * 60;
const MAX_TOKEN_LENGTH: usize = 16 * 1024;
const EMBEDDED_PUBLIC_KEYS_JSON: &str = include_str!("../../workflow-entitlement-public-keys.json");

static PUBLIC_KEYS: OnceLock<Result<BTreeMap<String, Vec<u8>>, String>> = OnceLock::new();

#[derive(Debug, Clone, Deserialize, Serialize)]
struct WorkflowEntitlementClaims {
    user_id: i64,
    product: String,
    is_vip: bool,
    vip_expires_at: Option<String>,
    enabled_workflows: Vec<String>,
    allowed_workflows: Vec<String>,
    #[serde(default)]
    free_workflows: Vec<String>,
    iss: String,
    sub: String,
    aud: serde_json::Value,
    exp: u64,
    nbf: u64,
    iat: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowEntitlementVerification {
    status: &'static str,
    kid: String,
    user_id: i64,
    product: String,
    is_vip: bool,
    vip_expires_at: Option<String>,
    enabled_workflows: Vec<String>,
    allowed_workflows: Vec<String>,
    free_workflows: Vec<String>,
    issued_at_ms: u64,
    not_before_ms: u64,
    expires_at_ms: u64,
}

#[tauri::command]
pub fn verify_workflow_entitlement(
    token: String,
    expected_user_id: i64,
) -> Result<WorkflowEntitlementVerification, String> {
    verify_token(&token, expected_user_id)
}

fn verify_token(
    token: &str,
    expected_user_id: i64,
) -> Result<WorkflowEntitlementVerification, String> {
    verify_token_with_keys(token, expected_user_id, public_keys()?)
}

fn verify_token_with_keys(
    token: &str,
    expected_user_id: i64,
    keys: &BTreeMap<String, Vec<u8>>,
) -> Result<WorkflowEntitlementVerification, String> {
    let token = token.trim();
    if token.is_empty() || token.len() > MAX_TOKEN_LENGTH || token.matches('.').count() != 2 {
        return Err("WORKFLOW_ENTITLEMENT_INVALID: 授权租约格式无效".to_string());
    }
    if expected_user_id <= 0 {
        return Err("WORKFLOW_ENTITLEMENT_USER_MISMATCH: 授权用户无效".to_string());
    }

    let header = decode_header(token)
        .map_err(|_| "WORKFLOW_ENTITLEMENT_INVALID: 无法读取授权租约头".to_string())?;
    if header.alg != Algorithm::EdDSA {
        return Err("WORKFLOW_ENTITLEMENT_ALGORITHM: 授权租约算法无效".to_string());
    }
    let kid = header
        .kid
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "WORKFLOW_ENTITLEMENT_UNKNOWN_KID: 授权租约缺少 kid".to_string())?;
    let key_der = keys
        .get(&kid)
        .ok_or_else(|| "WORKFLOW_ENTITLEMENT_UNKNOWN_KID: 授权租约密钥版本未知".to_string())?;
    let decoding_key = DecodingKey::from_ed_der(key_der);

    let strict = decode::<WorkflowEntitlementClaims>(token, &decoding_key, &validation(true));
    let (claims, expired) = match strict {
        Ok(data) => (data.claims, false),
        Err(error) if matches!(error.kind(), ErrorKind::ExpiredSignature) => {
            let data =
                decode::<WorkflowEntitlementClaims>(token, &decoding_key, &validation(false))
                    .map_err(map_decode_error)?;
            (data.claims, true)
        }
        Err(error) => return Err(map_decode_error(error)),
    };

    if claims.product != EXPECTED_PRODUCT {
        return Err("WORKFLOW_ENTITLEMENT_PRODUCT: 授权租约产品不匹配".to_string());
    }
    if claims.user_id != expected_user_id || claims.sub != format!("user:{expected_user_id}") {
        return Err("WORKFLOW_ENTITLEMENT_USER_MISMATCH: 授权租约不属于当前用户".to_string());
    }
    let now = unix_timestamp_seconds()?;
    if claims.iat > now.saturating_add(CLOCK_SKEW_SECONDS) {
        return Err("WORKFLOW_ENTITLEMENT_NOT_YET_VALID: 授权租约签发时间无效".to_string());
    }
    if claims.exp <= claims.iat
        || claims.exp.saturating_sub(claims.iat) > MAX_LEASE_SECONDS + CLOCK_SKEW_SECONDS
    {
        return Err("WORKFLOW_ENTITLEMENT_DURATION: 授权租约有效期无效".to_string());
    }

    Ok(WorkflowEntitlementVerification {
        status: if expired { "expired" } else { "valid" },
        kid,
        user_id: claims.user_id,
        product: claims.product,
        is_vip: claims.is_vip,
        vip_expires_at: claims.vip_expires_at,
        enabled_workflows: normalize_workflow_keys(claims.enabled_workflows),
        allowed_workflows: normalize_workflow_keys(claims.allowed_workflows),
        free_workflows: normalize_workflow_keys(claims.free_workflows),
        issued_at_ms: claims.iat.saturating_mul(1000),
        not_before_ms: claims.nbf.saturating_mul(1000),
        expires_at_ms: claims.exp.saturating_mul(1000),
    })
}

fn unix_timestamp_seconds() -> Result<u64, String> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .map_err(|_| "WORKFLOW_ENTITLEMENT_CLOCK: 系统时间无效".to_string())
}

fn validation(validate_exp: bool) -> Validation {
    let mut validation = Validation::new(Algorithm::EdDSA);
    validation.set_issuer(&[EXPECTED_ISSUER]);
    validation.set_audience(&[EXPECTED_AUDIENCE]);
    validation.set_required_spec_claims(&["exp", "nbf", "iat", "iss", "aud", "sub"]);
    validation.validate_exp = validate_exp;
    validation.validate_nbf = true;
    validation.leeway = CLOCK_SKEW_SECONDS;
    validation
}

fn public_keys() -> Result<&'static BTreeMap<String, Vec<u8>>, String> {
    PUBLIC_KEYS
        .get_or_init(|| {
            let encoded: BTreeMap<String, String> = serde_json::from_str(EMBEDDED_PUBLIC_KEYS_JSON)
                .map_err(|_| "WORKFLOW_ENTITLEMENT_KEYS: 内置授权公钥清单无效".to_string())?;
            let mut decoded = BTreeMap::new();
            for (kid, value) in encoded {
                if kid.trim().is_empty() {
                    return Err("WORKFLOW_ENTITLEMENT_KEYS: 内置授权 kid 无效".to_string());
                }
                let der = STANDARD
                    .decode(value.trim())
                    .map_err(|_| "WORKFLOW_ENTITLEMENT_KEYS: 内置授权公钥无效".to_string())?;
                if der.len() != 32 {
                    return Err("WORKFLOW_ENTITLEMENT_KEYS: 内置授权公钥长度无效".to_string());
                }
                decoded.insert(kid, der);
            }
            if decoded.is_empty() {
                return Err("WORKFLOW_ENTITLEMENT_KEYS: 未内置授权公钥".to_string());
            }
            Ok(decoded)
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn normalize_workflow_keys(values: Vec<String>) -> Vec<String> {
    values
        .into_iter()
        .map(|value| value.trim().to_string())
        .filter(|value| {
            !value.is_empty()
                && value.len() <= 64
                && value
                    .chars()
                    .all(|character| character.is_ascii_lowercase() || character == '_')
        })
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn map_decode_error(error: jsonwebtoken::errors::Error) -> String {
    match error.kind() {
        ErrorKind::InvalidSignature => {
            "WORKFLOW_ENTITLEMENT_SIGNATURE: 授权租约签名无效".to_string()
        }
        ErrorKind::InvalidIssuer => "WORKFLOW_ENTITLEMENT_ISSUER: 授权租约签发方无效".to_string(),
        ErrorKind::InvalidAudience => "WORKFLOW_ENTITLEMENT_AUDIENCE: 授权租约受众无效".to_string(),
        ErrorKind::ImmatureSignature => {
            "WORKFLOW_ENTITLEMENT_NOT_YET_VALID: 授权租约尚未生效".to_string()
        }
        ErrorKind::ExpiredSignature => "WORKFLOW_ENTITLEMENT_EXPIRED: 授权租约已过期".to_string(),
        _ => "WORKFLOW_ENTITLEMENT_INVALID: 授权租约校验失败".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jsonwebtoken::{encode, EncodingKey, Header};

    const CURRENT_PRIVATE_DER_B64: &str =
        "MC4CAQAwBQYDK2VwBCIEIJ1hsZ3v/VpguoRK9JLsLMREScVpezJpGXA7rAMcrn9g";
    const PREVIOUS_PRIVATE_DER_B64: &str =
        "MC4CAQAwBQYDK2VwBCIEIEzNCJso/5banbbDRuwRTg9bijGfNaumJNqM9u1PuKb7";
    const CURRENT_PUBLIC_DER_B64: &str = "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=";
    const PREVIOUS_PUBLIC_DER_B64: &str = "PUAXw+hDiVqStwqnTRt+vJyYLM8uxJaMwM1V8Sr0Zgw=";

    fn claims(now: u64) -> WorkflowEntitlementClaims {
        WorkflowEntitlementClaims {
            user_id: 42,
            product: EXPECTED_PRODUCT.to_string(),
            is_vip: true,
            vip_expires_at: Some("2026-08-01T00:00:00Z".to_string()),
            enabled_workflows: vec!["contract_review".to_string(), "timeline".to_string()],
            allowed_workflows: vec!["contract_review".to_string(), "timeline".to_string()],
            free_workflows: vec!["document_desensitization".to_string()],
            iss: EXPECTED_ISSUER.to_string(),
            sub: "user:42".to_string(),
            aud: serde_json::Value::String(EXPECTED_AUDIENCE.to_string()),
            exp: now + 3600,
            nbf: now,
            iat: now,
        }
    }

    fn sign_with(kid: &str, claims: &WorkflowEntitlementClaims, private_b64: &str) -> String {
        let private_der = STANDARD.decode(private_b64).expect("private der");
        let mut header = Header::new(Algorithm::EdDSA);
        header.kid = Some(kid.to_string());
        encode(&header, claims, &EncodingKey::from_ed_der(&private_der)).expect("encode")
    }

    fn test_public_keys() -> BTreeMap<String, Vec<u8>> {
        BTreeMap::from([
            (
                "mty-workflow-2026-01".to_string(),
                STANDARD
                    .decode(CURRENT_PUBLIC_DER_B64)
                    .expect("current public der"),
            ),
            (
                "mty-workflow-2025-12".to_string(),
                STANDARD
                    .decode(PREVIOUS_PUBLIC_DER_B64)
                    .expect("previous public der"),
            ),
        ])
    }

    fn verify_test_token(
        token: &str,
        expected_user_id: i64,
    ) -> Result<WorkflowEntitlementVerification, String> {
        verify_token_with_keys(token, expected_user_id, &test_public_keys())
    }

    fn unix_now() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock")
            .as_secs()
    }

    #[test]
    fn verifies_valid_current_key_token() {
        let token = sign_with(
            "mty-workflow-2026-01",
            &claims(unix_now()),
            CURRENT_PRIVATE_DER_B64,
        );
        let verified = verify_test_token(&token, 42).expect("verify");
        assert_eq!(verified.status, "valid");
        assert!(verified.is_vip);
    }

    #[test]
    fn rejects_tampered_payload() {
        let token = sign_with(
            "mty-workflow-2026-01",
            &claims(unix_now()),
            CURRENT_PRIVATE_DER_B64,
        );
        let mut segments = token.split('.').map(str::to_string).collect::<Vec<_>>();
        let replacement = if segments[1].starts_with('a') {
            "b"
        } else {
            "a"
        };
        segments[1].replace_range(0..1, replacement);
        assert!(verify_test_token(&segments.join("."), 42)
            .unwrap_err()
            .contains("SIGNATURE"));
    }

    #[test]
    fn rejects_wrong_signature_and_unknown_kid() {
        let now = unix_now();
        let wrong = sign_with(
            "mty-workflow-2026-01",
            &claims(now),
            PREVIOUS_PRIVATE_DER_B64,
        );
        assert!(verify_test_token(&wrong, 42)
            .unwrap_err()
            .contains("SIGNATURE"));

        let unknown = sign_with("unknown", &claims(now), CURRENT_PRIVATE_DER_B64);
        assert!(verify_test_token(&unknown, 42)
            .unwrap_err()
            .contains("UNKNOWN_KID"));
    }

    #[test]
    fn rejects_user_audience_and_product_mismatch() {
        let now = unix_now();
        let token = sign_with(
            "mty-workflow-2026-01",
            &claims(now),
            CURRENT_PRIVATE_DER_B64,
        );
        assert!(verify_test_token(&token, 7)
            .unwrap_err()
            .contains("USER_MISMATCH"));

        let mut wrong_audience = claims(now);
        wrong_audience.aud = serde_json::Value::String("another-client".to_string());
        let token = sign_with(
            "mty-workflow-2026-01",
            &wrong_audience,
            CURRENT_PRIVATE_DER_B64,
        );
        assert!(verify_test_token(&token, 42)
            .unwrap_err()
            .contains("AUDIENCE"));

        let mut wrong_product = claims(now);
        wrong_product.product = "doctor".to_string();
        let token = sign_with(
            "mty-workflow-2026-01",
            &wrong_product,
            CURRENT_PRIVATE_DER_B64,
        );
        assert!(verify_test_token(&token, 42)
            .unwrap_err()
            .contains("PRODUCT"));
    }

    #[test]
    fn exposes_expired_claims_only_as_expired_and_honors_clock_skew() {
        let now = unix_now();
        let mut expired = claims(now);
        expired.exp = now - CLOCK_SKEW_SECONDS - 1;
        expired.nbf = now - 3600;
        expired.iat = now - 3600;
        let token = sign_with("mty-workflow-2026-01", &expired, CURRENT_PRIVATE_DER_B64);
        assert_eq!(
            verify_test_token(&token, 42)
                .expect("expired verified")
                .status,
            "expired"
        );

        let mut within_skew = claims(now);
        within_skew.nbf = now + 30;
        let token = sign_with(
            "mty-workflow-2026-01",
            &within_skew,
            CURRENT_PRIVATE_DER_B64,
        );
        assert_eq!(
            verify_test_token(&token, 42).expect("within skew").status,
            "valid"
        );

        let mut beyond_skew = claims(now);
        beyond_skew.nbf = now + CLOCK_SKEW_SECONDS + 30;
        let token = sign_with(
            "mty-workflow-2026-01",
            &beyond_skew,
            CURRENT_PRIVATE_DER_B64,
        );
        assert!(verify_test_token(&token, 42)
            .unwrap_err()
            .contains("NOT_YET_VALID"));
    }

    #[test]
    fn rejects_future_issue_time_and_overlong_lease() {
        let now = unix_now();
        let mut future = claims(now);
        future.iat = now + CLOCK_SKEW_SECONDS + 1;
        future.nbf = now;
        let token = sign_with("mty-workflow-2026-01", &future, CURRENT_PRIVATE_DER_B64);
        assert!(verify_test_token(&token, 42)
            .unwrap_err()
            .contains("NOT_YET_VALID"));

        let mut overlong = claims(now);
        overlong.exp = now + MAX_LEASE_SECONDS + CLOCK_SKEW_SECONDS + 1;
        let token = sign_with("mty-workflow-2026-01", &overlong, CURRENT_PRIVATE_DER_B64);
        assert!(verify_test_token(&token, 42)
            .unwrap_err()
            .contains("DURATION"));
    }

    #[test]
    fn embedded_production_keys_are_well_formed() {
        let keys = public_keys().expect("embedded production keys");
        assert_eq!(keys.len(), 2);
        assert_eq!(keys["mty-workflow-2026-01"].len(), 32);
        assert_eq!(keys["mty-workflow-2025-12"].len(), 32);
    }
}
