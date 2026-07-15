use dirs::home_dir;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Mutex;

const CREDENTIAL_SERVICE: &str = "com.maotouying.desktop";
const DEVELOPMENT_IMPORT_KEYS: [&str; 6] = [
    "auth.tokens",
    "llm.api_key.openai",
    "llm.api_key.anthropic",
    "llm.api_key.glm",
    "llm.api_key.minimax",
    "llm.api_key.deepseek",
];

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

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn credential_entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(CREDENTIAL_SERVICE, key)
        .map_err(|error| format!("FILE_IO: 创建系统凭据项失败：{}", error))
}

#[tauri::command]
pub fn set_secure_credential(key: String, value: String) -> Result<(), String> {
    let key = validate_credential_key(&key)?;
    if value.is_empty() {
        return delete_secure_credential(key.to_string());
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        credential_entry(key)?
            .set_password(&value)
            .map_err(|error| format!("FILE_IO: 写入系统凭据存储失败：{}", error))
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    Err("UNSUPPORTED_PLATFORM: 当前平台尚未接入系统凭据存储".to_string())
}

#[tauri::command]
pub fn get_secure_credential(key: String) -> Result<Option<String>, String> {
    let key = validate_credential_key(&key)?;

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        match credential_entry(key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(format!("FILE_IO: 读取系统凭据存储失败：{}", error)),
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    Err("UNSUPPORTED_PLATFORM: 当前平台尚未接入系统凭据存储".to_string())
}

#[tauri::command]
pub fn delete_secure_credential(key: String) -> Result<(), String> {
    let key = validate_credential_key(&key)?;

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        match credential_entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(format!("FILE_IO: 删除系统凭据失败：{}", error)),
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    Err("UNSUPPORTED_PLATFORM: 当前平台尚未接入系统凭据存储".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentCredentialImport {
    values: BTreeMap<String, String>,
    failed_keys: Vec<String>,
}

#[tauri::command]
pub fn import_development_keychain_credentials() -> Result<DevelopmentCredentialImport, String> {
    #[cfg(all(target_os = "macos", debug_assertions))]
    {
        if credential_storage_mode() != "development_local" {
            return Err("UNSUPPORTED_PLATFORM: 当前开发进程未启用本地凭据回退".to_string());
        }

        let mut values = BTreeMap::new();
        let mut failed_keys = Vec::new();
        for key in DEVELOPMENT_IMPORT_KEYS {
            match credential_entry(key)?.get_password() {
                Ok(value) => {
                    values.insert(key.to_string(), value);
                }
                Err(keyring::Error::NoEntry) => {}
                Err(_) => failed_keys.push(key.to_string()),
            }
        }
        Ok(DevelopmentCredentialImport {
            values,
            failed_keys,
        })
    }

    #[cfg(not(all(target_os = "macos", debug_assertions)))]
    Err("UNSUPPORTED_PLATFORM: 仅 macOS debug 构建支持开发凭据导入".to_string())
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
}
