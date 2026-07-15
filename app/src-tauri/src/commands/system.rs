use dirs::home_dir;
use std::sync::Mutex;

const CREDENTIAL_SERVICE: &str = "com.maotouying.desktop";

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
pub fn get_runtime_platform() -> &'static str {
    std::env::consts::OS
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
pub fn secure_credential_store_available() -> bool {
    cfg!(any(target_os = "windows", target_os = "macos"))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_platform_matches_compile_target() {
        assert_eq!(get_runtime_platform(), std::env::consts::OS);
    }

    #[test]
    fn validates_credential_keys() {
        assert!(validate_credential_key("auth.tokens").is_ok());
        assert!(validate_credential_key("llm.api_key.openai").is_ok());
        assert!(validate_credential_key("").is_err());
        assert!(validate_credential_key("contains spaces").is_err());
    }
}
