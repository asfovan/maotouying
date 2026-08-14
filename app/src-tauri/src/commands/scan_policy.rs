use ignore::WalkBuilder;
use std::path::Path;

pub const SKIP_DIRS: &[&str] = &[
    ".zhenguo",
    ".git",
    "node_modules",
    "target",
    "dist",
    ".cache",
    ".versions",
];

pub const OCR_SOURCE_EXTENSIONS: &[&str] = &["pdf", "docx", "jpg", "jpeg", "png"];
pub const OCR_IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png"];

pub fn should_include_entry(path: &Path) -> bool {
    path.file_name()
        .and_then(|value| value.to_str())
        .map(|name| !SKIP_DIRS.contains(&name))
        .unwrap_or(true)
}

pub fn case_walk_builder(root: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(true)
        .git_ignore(false)
        .git_exclude(false)
        .git_global(false)
        .follow_links(false);
    builder
}
