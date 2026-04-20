use dirs::home_dir;

#[tauri::command]
pub fn get_user_home() -> Result<String, String> {
    let path = home_dir().ok_or_else(|| "Failed to resolve user home directory".to_string())?;

    Ok(path.to_string_lossy().replace('\\', "/"))
}
