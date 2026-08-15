use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use regex::Regex;
use serde::Deserialize;

use super::baidu_ocr::{
    BAIDU_ACCURATE_BASIC_RAW_MAX_BYTES, BAIDU_DOCUMENT_RAW_MAX_BYTES,
    BAIDU_OFFICE_DOCUMENT_RAW_MAX_BYTES,
};
use super::documents::{
    DEFAULT_GLM_OCR_API_URL, DEFAULT_GLM_OCR_MODEL, DOCUMENT_READ_PROGRESS_FIELD_NAMES,
    GLM_OCR_MAX_CONCURRENCY, OCR_BATCH_CONCURRENCY, OCR_REQUEST_TIMEOUT_SECONDS,
    OCR_WINDOW_RETRY_BUDGET_SECONDS,
};
use super::fs::{CASE_SYSTEM_DIRS, LEGACY_DOC_EXTS, MAX_PDF_BYTES, OFFICE_EXTS};
use super::llm::ALLOWED_LLM_URL_PREFIXES;
use super::scan_policy::{OCR_IMAGE_EXTENSIONS, OCR_SOURCE_EXTENSIONS};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContractSnapshots {
    rust_error_codes: Vec<String>,
    case_system_directories: Vec<String>,
    extensions: ExtensionSnapshots,
    llm_allowed_prefixes: Vec<String>,
    glm_ocr: GlmOcrSnapshot,
    ocr_timeouts: OcrTimeoutSnapshot,
    file_size_limits: FileSizeLimitSnapshot,
    baidu_ocr_modes: Vec<BaiduOcrModeSnapshot>,
    document_read_progress_field_names: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExtensionSnapshots {
    native_parse: Vec<String>,
    ocr_source: Vec<String>,
    ocr_images: Vec<String>,
    legacy_office: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GlmOcrSnapshot {
    api_url: String,
    model: String,
    max_concurrency: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OcrTimeoutSnapshot {
    rust_request_seconds: u64,
    rust_window_retry_budget_seconds: u64,
    chat_timeout_ms: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileSizeLimitSnapshot {
    rust_pdf_max_bytes: u64,
    batch_file_size_limit: u64,
}

#[derive(Debug, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
struct BaiduOcrModeSnapshot {
    id: String,
    backend_id: String,
    compatibility_backend_id: Option<String>,
    max_bytes: usize,
}

fn snapshots() -> ContractSnapshots {
    serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../contract-snapshots.json"
    )))
    .expect("contract snapshot JSON")
}

fn collect_rs_files(directory: &Path, output: &mut Vec<std::path::PathBuf>) {
    for entry in fs::read_dir(directory).expect("read Rust source directory") {
        let path = entry.expect("Rust source entry").path();
        if path.is_dir() {
            collect_rs_files(&path, output);
        } else if path.extension().and_then(|value| value.to_str()) == Some("rs") {
            output.push(path);
        }
    }
}

fn detected_error_codes() -> BTreeSet<String> {
    let prefixed_pattern =
        Regex::new(r#"\"([A-Z][A-Z0-9_]{2,}):"#).expect("error code prefix regex");
    let constant_pattern = Regex::new(
        r#"(?:pub(?:\(crate\))?\s+)?const\s+([A-Z][A-Z0-9_]{2,})\s*:\s*&str\s*=\s*\"([A-Z][A-Z0-9_]{2,})\";"#,
    )
    .expect("error code constant regex");
    let mut files = Vec::new();
    collect_rs_files(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("src").as_path(),
        &mut files,
    );
    let mut codes = BTreeSet::new();
    for path in files {
        let source = fs::read_to_string(path).expect("read Rust source");
        for captures in prefixed_pattern.captures_iter(&source) {
            let code = captures[1].to_string();
            if code != "ERR" {
                codes.insert(code);
            }
        }
        for captures in constant_pattern.captures_iter(&source) {
            if captures[1] == captures[2] {
                codes.insert(captures[2].to_string());
            }
        }
    }
    codes
}

fn strings(values: &[&str]) -> BTreeSet<String> {
    values.iter().map(|value| (*value).to_string()).collect()
}

#[test]
fn rust_error_code_literals_match_the_shared_snapshot() {
    assert_eq!(
        detected_error_codes(),
        snapshots().rust_error_codes.into_iter().collect()
    );
}

#[test]
fn rust_extensions_directories_and_endpoints_match_the_shared_snapshot() {
    let snapshot = snapshots();
    assert_eq!(
        strings(CASE_SYSTEM_DIRS),
        snapshot.case_system_directories.into_iter().collect()
    );
    assert_eq!(
        strings(OFFICE_EXTS),
        snapshot.extensions.native_parse.into_iter().collect()
    );
    assert_eq!(
        strings(OCR_SOURCE_EXTENSIONS),
        snapshot.extensions.ocr_source.into_iter().collect()
    );
    assert_eq!(
        strings(OCR_IMAGE_EXTENSIONS),
        snapshot.extensions.ocr_images.into_iter().collect()
    );
    assert_eq!(
        strings(LEGACY_DOC_EXTS),
        snapshot.extensions.legacy_office.into_iter().collect()
    );
    assert_eq!(
        strings(ALLOWED_LLM_URL_PREFIXES),
        snapshot.llm_allowed_prefixes.into_iter().collect()
    );
    assert_eq!(snapshot.glm_ocr.api_url, DEFAULT_GLM_OCR_API_URL);
    assert_eq!(snapshot.glm_ocr.model, DEFAULT_GLM_OCR_MODEL);
    assert_eq!(snapshot.glm_ocr.max_concurrency, GLM_OCR_MAX_CONCURRENCY);
    assert!(OCR_BATCH_CONCURRENCY <= snapshot.glm_ocr.max_concurrency);
    assert_eq!(
        snapshot.ocr_timeouts.rust_request_seconds,
        OCR_REQUEST_TIMEOUT_SECONDS
    );
    assert_eq!(
        snapshot.ocr_timeouts.rust_window_retry_budget_seconds,
        OCR_WINDOW_RETRY_BUDGET_SECONDS
    );
    assert!(
        snapshot.ocr_timeouts.chat_timeout_ms >= (OCR_WINDOW_RETRY_BUDGET_SECONDS + 30) * 1_000
    );
    assert_eq!(snapshot.file_size_limits.rust_pdf_max_bytes, MAX_PDF_BYTES);
    assert_eq!(
        snapshot.file_size_limits.batch_file_size_limit,
        MAX_PDF_BYTES
    );
    assert_eq!(
        strings(DOCUMENT_READ_PROGRESS_FIELD_NAMES),
        snapshot
            .document_read_progress_field_names
            .into_iter()
            .collect()
    );
}

#[test]
fn rust_baidu_modes_match_the_shared_snapshot() {
    let actual = BTreeSet::from([
        BaiduOcrModeSnapshot {
            id: "document_parse".to_string(),
            backend_id: "baidu:document_parse".to_string(),
            compatibility_backend_id: None,
            max_bytes: BAIDU_DOCUMENT_RAW_MAX_BYTES,
        },
        BaiduOcrModeSnapshot {
            id: "accurate_basic".to_string(),
            backend_id: "baidu:accurate_basic".to_string(),
            compatibility_backend_id: Some("baidu:accurate_basic+document_parse".to_string()),
            max_bytes: BAIDU_ACCURATE_BASIC_RAW_MAX_BYTES,
        },
        BaiduOcrModeSnapshot {
            id: "office_document".to_string(),
            backend_id: "baidu:office_document".to_string(),
            compatibility_backend_id: Some("baidu:office_document+document_parse".to_string()),
            max_bytes: BAIDU_OFFICE_DOCUMENT_RAW_MAX_BYTES,
        },
    ]);
    assert_eq!(actual, snapshots().baidu_ocr_modes.into_iter().collect());
}
