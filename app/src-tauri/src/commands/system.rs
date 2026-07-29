use dirs::home_dir;
use serde::Serialize;
use std::collections::BTreeMap;
#[cfg(any(test, all(target_os = "macos", debug_assertions)))]
use std::collections::BTreeSet;
use std::sync::Mutex;

#[cfg(target_os = "windows")]
const WINDOWS_CREDENTIAL_SERVICE: &str = "com.maotouying.desktop";
#[cfg(target_os = "macos")]
const MACOS_CREDENTIAL_SERVICE: &str = "com.maotouying.desktop.credentials.v2";
#[cfg(target_os = "macos")]
const LEGACY_MACOS_CREDENTIAL_SERVICE: &str = "com.maotouying.desktop";
#[cfg(any(test, all(target_os = "macos", debug_assertions)))]
const DEVELOPMENT_IMPORT_MAX_KEYS: usize = 32;

#[derive(Default)]
pub struct UnsavedDocumentState {
    count: Mutex<usize>,
}

impl UnsavedDocumentState {
    pub fn count(&self) -> usize {
        self.count.lock().map(|count| *count).unwrap_or(0)
    }
}

#[tauri::command]
pub fn get_user_home() -> Result<String, String> {
    let path = home_dir().ok_or_else(|| "Failed to resolve user home directory".to_string())?;

    Ok(path.to_string_lossy().replace('\\', "/"))
}

#[tauri::command]
pub fn set_unsaved_document_count(
    state: tauri::State<'_, UnsavedDocumentState>,
    count: usize,
) -> Result<(), String> {
    let mut current = state
        .count
        .lock()
        .map_err(|_| "FILE_IO: 未保存文档状态锁已损坏".to_string())?;
    *current = count.min(10_000);
    Ok(())
}

fn validate_credential_key(key: &str) -> Result<&str, String> {
    let trimmed = key.trim();
    if trimmed.is_empty()
        || trimmed.len() > 128
        || !trimmed
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._:-".contains(character))
    {
        return Err("MISSING_CONFIG: 凭据键无效".to_string());
    }
    Ok(trimmed)
}

#[cfg(any(test, all(target_os = "macos", debug_assertions)))]
fn normalize_development_import_keys(keys: Vec<String>) -> Result<Vec<String>, String> {
    if keys.is_empty() || keys.len() > DEVELOPMENT_IMPORT_MAX_KEYS {
        return Err("MISSING_CONFIG: 开发凭据导入范围无效".to_string());
    }

    let mut normalized = BTreeSet::new();
    for key in keys {
        normalized.insert(validate_credential_key(&key)?.to_string());
    }
    Ok(normalized.into_iter().collect())
}

#[tauri::command]
pub fn credential_storage_mode() -> &'static str {
    if cfg!(target_os = "windows") || cfg!(all(target_os = "macos", not(debug_assertions))) {
        return "secure";
    }

    if cfg!(all(target_os = "macos", debug_assertions)) {
        if std::env::var("MAOTOUYING_DEV_KEYCHAIN").as_deref() == Ok("1") {
            return "secure";
        }
        return "development_local";
    }

    "local"
}

#[tauri::command]
pub fn secure_credential_store_available() -> bool {
    credential_storage_mode() == "secure"
}

#[cfg(target_os = "windows")]
fn credential_entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(WINDOWS_CREDENTIAL_SERVICE, key)
        .map_err(|error| format!("FILE_IO: 创建系统凭据项失败：{}", error))
}

#[cfg(target_os = "macos")]
fn is_macos_noninteractive_miss(error: security_framework::base::Error) -> bool {
    matches!(error.code(), -25_300 | -25_308 | -25_293 | -25_244 | -128)
}

#[cfg(target_os = "macos")]
fn read_macos_credential_without_ui(service: &str, key: &str) -> Result<Option<String>, String> {
    use security_framework::item::{ItemClass, ItemSearchOptions, SearchResult};

    let mut search = ItemSearchOptions::new();
    search
        .class(ItemClass::generic_password())
        .service(service)
        .account(key)
        .load_data(true)
        .skip_authenticated_items(true);

    match search.search() {
        Ok(results) => results
            .into_iter()
            .find_map(|result| match result {
                SearchResult::Data(value) => Some(value),
                _ => None,
            })
            .map(String::from_utf8)
            .transpose()
            .map_err(|error| format!("FILE_IO: 系统凭据内容不是有效 UTF-8：{}", error)),
        Err(error) if is_macos_noninteractive_miss(error) => Ok(None),
        Err(error) => Err(format!("FILE_IO: 读取系统凭据存储失败：{}", error)),
    }
}

#[cfg(all(target_os = "macos", debug_assertions))]
fn read_macos_credential_with_ui(service: &str, key: &str) -> Result<Option<String>, String> {
    use security_framework::item::{ItemClass, ItemSearchOptions, SearchResult};

    let mut search = ItemSearchOptions::new();
    search
        .class(ItemClass::generic_password())
        .service(service)
        .account(key)
        .load_data(true);

    match search.search() {
        Ok(results) => results
            .into_iter()
            .find_map(|result| match result {
                SearchResult::Data(value) => Some(value),
                _ => None,
            })
            .map(String::from_utf8)
            .transpose()
            .map_err(|error| format!("FILE_IO: 系统凭据内容不是有效 UTF-8：{}", error)),
        Err(error) if error.code() == -25_300 => Ok(None),
        Err(error) => Err(format!("FILE_IO: 未获系统钥匙串读取授权：{}", error)),
    }
}

#[cfg(all(target_os = "macos", debug_assertions))]
fn import_macos_development_credential(
    key: &str,
    allow_ui: bool,
) -> Result<Option<String>, String> {
    if let Some(value) = read_macos_credential_without_ui(MACOS_CREDENTIAL_SERVICE, key)? {
        return Ok(Some(value));
    }
    if let Some(value) = read_macos_credential_without_ui(LEGACY_MACOS_CREDENTIAL_SERVICE, key)? {
        return Ok(Some(value));
    }
    if !allow_ui {
        return Ok(None);
    }

    if let Some(value) = read_macos_credential_with_ui(MACOS_CREDENTIAL_SERVICE, key)? {
        return Ok(Some(value));
    }
    read_macos_credential_with_ui(LEGACY_MACOS_CREDENTIAL_SERVICE, key)
}

#[cfg(target_os = "macos")]
fn write_macos_credential(key: &str, value: &str) -> Result<(), String> {
    security_framework::passwords::set_generic_password(
        MACOS_CREDENTIAL_SERVICE,
        key,
        value.as_bytes(),
    )
    .map_err(|error| format!("FILE_IO: 写入系统凭据存储失败：{}", error))
}

#[cfg(target_os = "macos")]
fn delete_macos_credential_without_ui(service: &str, key: &str) -> Result<(), String> {
    use security_framework::item::{ItemClass, ItemSearchOptions};

    let mut search = ItemSearchOptions::new();
    search
        .class(ItemClass::generic_password())
        .service(service)
        .account(key)
        .skip_authenticated_items(true);

    match search.delete() {
        Ok(()) => Ok(()),
        Err(error) if is_macos_noninteractive_miss(error) => Ok(()),
        Err(error) => Err(format!("FILE_IO: 删除系统凭据失败：{}", error)),
    }
}

#[cfg(target_os = "macos")]
fn get_macos_credential(key: &str) -> Result<Option<String>, String> {
    if let Some(value) = read_macos_credential_without_ui(MACOS_CREDENTIAL_SERVICE, key)? {
        return Ok(Some(value));
    }

    let legacy = match read_macos_credential_without_ui(LEGACY_MACOS_CREDENTIAL_SERVICE, key) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("[credentials] skipped legacy macOS credential {key}: {error}");
            None
        }
    };
    let Some(value) = legacy else {
        return Ok(None);
    };

    write_macos_credential(key, &value)?;
    let _ = delete_macos_credential_without_ui(LEGACY_MACOS_CREDENTIAL_SERVICE, key);
    Ok(Some(value))
}

fn set_secure_credential_blocking(key: String, value: String) -> Result<(), String> {
    if value.is_empty() {
        return delete_secure_credential_blocking(key);
    }

    #[cfg(target_os = "windows")]
    {
        credential_entry(&key)?
            .set_password(&value)
            .map_err(|error| format!("FILE_IO: 写入系统凭据存储失败：{}", error))
    }

    #[cfg(target_os = "macos")]
    {
        write_macos_credential(&key, &value)?;
        let _ = delete_macos_credential_without_ui(LEGACY_MACOS_CREDENTIAL_SERVICE, &key);
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    Err("UNSUPPORTED_PLATFORM: 当前平台尚未接入系统凭据存储".to_string())
}

#[tauri::command]
pub async fn set_secure_credential(key: String, value: String) -> Result<(), String> {
    let key = validate_credential_key(&key)?.to_string();
    tauri::async_runtime::spawn_blocking(move || set_secure_credential_blocking(key, value))
        .await
        .map_err(|error| format!("FILE_IO: 系统凭据写入线程失败：{}", error))?
}

fn get_secure_credential_blocking(key: String) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        match credential_entry(&key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(format!("FILE_IO: 读取系统凭据存储失败：{}", error)),
        }
    }

    #[cfg(target_os = "macos")]
    {
        get_macos_credential(&key)
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    Err("UNSUPPORTED_PLATFORM: 当前平台尚未接入系统凭据存储".to_string())
}

#[tauri::command]
pub async fn get_secure_credential(key: String) -> Result<Option<String>, String> {
    let key = validate_credential_key(&key)?.to_string();
    tauri::async_runtime::spawn_blocking(move || get_secure_credential_blocking(key))
        .await
        .map_err(|error| format!("FILE_IO: 系统凭据读取线程失败：{}", error))?
}

fn delete_secure_credential_blocking(key: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        match credential_entry(&key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(format!("FILE_IO: 删除系统凭据失败：{}", error)),
        }
    }

    #[cfg(target_os = "macos")]
    {
        delete_macos_credential_without_ui(MACOS_CREDENTIAL_SERVICE, &key)?;
        delete_macos_credential_without_ui(LEGACY_MACOS_CREDENTIAL_SERVICE, &key)
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    Err("UNSUPPORTED_PLATFORM: 当前平台尚未接入系统凭据存储".to_string())
}

#[tauri::command]
pub async fn delete_secure_credential(key: String) -> Result<(), String> {
    let key = validate_credential_key(&key)?.to_string();
    tauri::async_runtime::spawn_blocking(move || delete_secure_credential_blocking(key))
        .await
        .map_err(|error| format!("FILE_IO: 系统凭据删除线程失败：{}", error))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentCredentialImport {
    values: BTreeMap<String, String>,
    failed_keys: Vec<String>,
}

#[tauri::command]
pub fn import_development_keychain_credentials(
    keys: Vec<String>,
    allow_ui: bool,
) -> Result<DevelopmentCredentialImport, String> {
    #[cfg(all(target_os = "macos", debug_assertions))]
    {
        if credential_storage_mode() != "development_local" {
            return Err("UNSUPPORTED_PLATFORM: 当前开发进程未启用本地凭据回退".to_string());
        }

        let keys = normalize_development_import_keys(keys)?;
        let mut values = BTreeMap::new();
        let mut failed_keys = Vec::new();
        for key in keys {
            match import_macos_development_credential(&key, allow_ui) {
                Ok(Some(value)) => {
                    values.insert(key, value);
                }
                Ok(None) => {}
                Err(_) => failed_keys.push(key),
            }
        }
        Ok(DevelopmentCredentialImport {
            values,
            failed_keys,
        })
    }

    #[cfg(not(all(target_os = "macos", debug_assertions)))]
    {
        let _ = (keys, allow_ui);
        Err("UNSUPPORTED_PLATFORM: 仅 macOS debug 构建支持开发凭据导入".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secure_store_is_opt_in_for_macos_debug_builds() {
        let expected_mode = if cfg!(target_os = "windows")
            || cfg!(all(target_os = "macos", not(debug_assertions)))
            || (cfg!(all(target_os = "macos", debug_assertions))
                && std::env::var("MAOTOUYING_DEV_KEYCHAIN").as_deref() == Ok("1"))
        {
            "secure"
        } else if cfg!(all(target_os = "macos", debug_assertions)) {
            "development_local"
        } else {
            "local"
        };
        assert_eq!(credential_storage_mode(), expected_mode);
        assert_eq!(
            secure_credential_store_available(),
            expected_mode == "secure"
        );
    }

    #[test]
    fn validates_credential_keys() {
        assert!(validate_credential_key("auth.tokens").is_ok());
        assert!(validate_credential_key("llm.api_key.openai").is_ok());
        assert!(validate_credential_key("").is_err());
        assert!(validate_credential_key("contains spaces").is_err());
    }

    #[test]
    fn validates_and_deduplicates_development_import_keys() {
        let keys = normalize_development_import_keys(vec![
            "auth.tokens".to_string(),
            "user.7.llm.api_key.glm".to_string(),
            "auth.tokens".to_string(),
        ])
        .expect("development import keys should be valid");

        assert_eq!(
            keys,
            vec![
                "auth.tokens".to_string(),
                "user.7.llm.api_key.glm".to_string(),
            ]
        );
        assert!(normalize_development_import_keys(Vec::new()).is_err());
        assert!(normalize_development_import_keys(vec!["invalid key".to_string()]).is_err());
        assert!(normalize_development_import_keys(
            (0..=DEVELOPMENT_IMPORT_MAX_KEYS)
                .map(|index| format!("key.{index}"))
                .collect(),
        )
        .is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_production_credentials_use_a_separate_service() {
        assert_ne!(MACOS_CREDENTIAL_SERVICE, LEGACY_MACOS_CREDENTIAL_SERVICE);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn inaccessible_macos_credentials_are_noninteractive_misses() {
        for code in [-25_300, -25_308, -25_293, -25_244, -128] {
            assert!(is_macos_noninteractive_miss(
                security_framework::base::Error::from_code(code)
            ));
        }
    }
}
