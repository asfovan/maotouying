use std::path::Path;

pub const FILE_NOT_FOUND: &str = "FILE_NOT_FOUND";
pub const PERMISSION_DENIED: &str = "PERMISSION_DENIED";
pub const FILE_EXISTS: &str = "FILE_EXISTS";
pub const FILE_IO: &str = "FILE_IO";
pub const ABORTED: &str = "ABORTED";
pub const INPUT_TOO_HEAVY: &str = "INPUT_TOO_HEAVY";

pub fn has_error_code(message: &str, code: &str) -> bool {
    message
        .strip_prefix(code)
        .is_some_and(|rest| rest.starts_with(':') || rest.starts_with('：'))
}

pub fn io_error_code(error: &std::io::Error) -> &'static str {
    match error.kind() {
        std::io::ErrorKind::NotFound => FILE_NOT_FOUND,
        std::io::ErrorKind::PermissionDenied => PERMISSION_DENIED,
        std::io::ErrorKind::AlreadyExists => FILE_EXISTS,
        _ => FILE_IO,
    }
}

pub fn format_io_error(action: &str, path: &Path, error: &std::io::Error) -> String {
    format!(
        "{}: {} '{}': {}",
        io_error_code(error),
        action,
        path.display(),
        error
    )
}

pub fn summarize_http_body(body: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return "上游服务未返回错误详情".to_string();
    }
    let shortened = trimmed.chars().take(240).collect::<String>();
    if trimmed.chars().count() > 240 {
        format!("{}...", shortened)
    } else {
        shortened
    }
}
