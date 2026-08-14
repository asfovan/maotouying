use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::commands::errors::format_io_error;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExpectedPathKind {
    File,
    Directory,
}

pub fn normalize_path_string(path: &Path) -> String {
    let normalized = path.to_string_lossy().replace('\\', "/");

    if normalized
        .get(..8)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("//?/UNC/"))
    {
        return format!("//{}", &normalized[8..]);
    }
    if normalized
        .get(..4)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("//?/"))
    {
        return normalized[4..].to_string();
    }

    normalized
}

pub fn normalize_path_for_comparison(path: &Path) -> String {
    let normalized = normalize_path_string(path);
    #[cfg(windows)]
    {
        normalized.to_lowercase()
    }
    #[cfg(not(windows))]
    normalized
}

pub fn is_link_or_reparse(metadata: &fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }

    #[cfg(not(target_os = "windows"))]
    false
}

fn reject_parent_components(path: &Path) -> Result<(), String> {
    if path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(format!(
            "PATH_OUT_OF_CASE: 路径不能包含 '..'：'{}'",
            path.display()
        ));
    }
    Ok(())
}

pub fn reject_link_components(path: &Path) -> Result<(), String> {
    let mut current = PathBuf::new();
    for component in path.components() {
        current.push(component.as_os_str());
        if !current.exists() {
            continue;
        }
        let metadata = fs::symlink_metadata(&current).map_err(|error| {
            format_io_error("Failed to inspect path component", &current, &error)
        })?;
        if is_link_or_reparse(&metadata) {
            return Err(format!(
                "PATH_OUT_OF_CASE: 拒绝符号链接或 junction 路径：'{}'",
                current.display()
            ));
        }
    }
    Ok(())
}

pub fn canonicalize_case_root(case_path: &Path) -> Result<PathBuf, String> {
    reject_parent_components(case_path)?;
    reject_link_components(case_path)?;
    let root = fs::canonicalize(case_path)
        .map_err(|error| format_io_error("Failed to canonicalize case root", case_path, &error))?;
    if !root.is_dir() {
        return Err(format!(
            "FILE_IO: 案件路径不是目录：'{}'",
            case_path.display()
        ));
    }
    Ok(root)
}

pub fn ensure_within_case(case_root: &Path, target: &Path) -> Result<(), String> {
    let root = normalize_path_for_comparison(case_root)
        .trim_end_matches('/')
        .to_string();
    let target_normalized = normalize_path_for_comparison(target);
    if target_normalized == root || target_normalized.starts_with(&format!("{root}/")) {
        return Ok(());
    }
    Err(format!(
        "PATH_OUT_OF_CASE: '{}' 不在案件目录 '{}' 内",
        target.display(),
        case_root.display()
    ))
}

pub fn resolve_new_path(path: &Path) -> Result<PathBuf, String> {
    reject_parent_components(path)?;
    let mut existing_parent = path.parent();
    while existing_parent.is_some_and(|parent| !parent.exists()) {
        existing_parent = existing_parent.and_then(Path::parent);
    }
    let existing_parent = existing_parent.ok_or_else(|| {
        format!(
            "FILE_IO: 找不到目标路径 '{}' 的已存在父目录",
            path.display()
        )
    })?;
    reject_link_components(existing_parent)?;
    let canonical_parent = fs::canonicalize(existing_parent).map_err(|error| {
        format_io_error("Failed to canonicalize parent", existing_parent, &error)
    })?;
    let suffix = path.strip_prefix(existing_parent).map_err(|_| {
        format!(
            "FILE_IO: Failed to resolve new target path '{}'",
            path.display()
        )
    })?;
    reject_parent_components(suffix)?;
    Ok(canonical_parent.join(suffix))
}

pub fn resolve_existing_case_path(
    case_path: &Path,
    target_path: &Path,
    expected_kind: ExpectedPathKind,
) -> Result<(PathBuf, PathBuf), String> {
    reject_parent_components(target_path)?;
    reject_link_components(target_path)?;
    let case_root = canonicalize_case_root(case_path)?;
    let requested = if target_path.is_absolute() {
        target_path.to_path_buf()
    } else {
        case_root.join(target_path)
    };
    reject_link_components(&requested)?;
    let target = fs::canonicalize(&requested)
        .map_err(|error| format_io_error("Failed to canonicalize case path", &requested, &error))?;
    ensure_within_case(&case_root, &target)?;

    let valid_kind = match expected_kind {
        ExpectedPathKind::File => target.is_file(),
        ExpectedPathKind::Directory => target.is_dir(),
    };
    if !valid_kind {
        let label = match expected_kind {
            ExpectedPathKind::File => "普通文件",
            ExpectedPathKind::Directory => "目录",
        };
        return Err(format!(
            "FILE_NOT_FOUND: 目标不是可访问的{}：'{}'",
            label,
            requested.display()
        ));
    }

    Ok((case_root, target))
}

pub fn relative_case_path(case_root: &Path, target: &Path) -> Result<String, String> {
    let relative = target.strip_prefix(case_root).map_err(|_| {
        format!(
            "PATH_OUT_OF_CASE: '{}' 不在案件目录 '{}' 内",
            target.display(),
            case_root.display()
        )
    })?;
    Ok(normalize_path_string(relative))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn accepts_files_inside_case_and_rejects_parent_escape() {
        let case = tempdir().expect("case");
        let file = case.path().join("materials").join("a.txt");
        fs::create_dir_all(file.parent().expect("parent")).expect("materials");
        fs::write(&file, b"a").expect("file");

        let (_, resolved) = resolve_existing_case_path(case.path(), &file, ExpectedPathKind::File)
            .expect("inside file");
        assert_eq!(resolved, fs::canonicalize(file).expect("canonical file"));

        let escaped = case
            .path()
            .join("materials")
            .join("..")
            .join("..")
            .join("outside.txt");
        assert!(
            resolve_existing_case_path(case.path(), &escaped, ExpectedPathKind::File)
                .expect_err("parent escape")
                .starts_with("PATH_OUT_OF_CASE:")
        );
    }

    #[test]
    fn normalizes_windows_verbatim_paths_for_api_consumers() {
        assert_eq!(
            normalize_path_string(Path::new(r"\\?\F:\cases\demo")),
            "F:/cases/demo"
        );
        assert_eq!(
            normalize_path_string(Path::new(r"\\?\UNC\server\share\demo")),
            "//server/share/demo"
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_case_and_verbatim_prefixes_share_one_containment_rule() {
        let case_root = Path::new(r"\\?\E:\Cases\Demo");
        let inside = Path::new(r"e:\cases\demo\materials\contract.pdf");
        let sibling = Path::new(r"E:\Cases\Demo-Outside\contract.pdf");

        assert!(ensure_within_case(case_root, inside).is_ok());
        assert!(ensure_within_case(case_root, sibling)
            .expect_err("sibling must not pass prefix containment")
            .starts_with("PATH_OUT_OF_CASE:"));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_pointing_inside_or_outside_case() {
        use std::os::unix::fs::symlink;

        let case = tempdir().expect("case");
        let outside = tempdir().expect("outside");
        let inside_file = case.path().join("inside.txt");
        let outside_file = outside.path().join("outside.txt");
        fs::write(&inside_file, b"inside").expect("inside file");
        fs::write(&outside_file, b"outside").expect("outside file");
        let inside_link = case.path().join("inside-link.txt");
        let outside_link = case.path().join("outside-link.txt");
        symlink(&inside_file, &inside_link).expect("inside link");
        symlink(&outside_file, &outside_link).expect("outside link");

        for link in [inside_link, outside_link] {
            assert!(
                resolve_existing_case_path(case.path(), &link, ExpectedPathKind::File)
                    .expect_err("symlink should fail")
                    .starts_with("PATH_OUT_OF_CASE:")
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_case_roots() {
        use std::os::unix::fs::symlink;

        let parent = tempdir().expect("parent");
        let case = parent.path().join("case");
        fs::create_dir(&case).expect("case");
        let linked_case = parent.path().join("linked-case");
        symlink(&case, &linked_case).expect("case symlink");

        assert!(canonicalize_case_root(&linked_case)
            .expect_err("symlinked case root should fail")
            .starts_with("PATH_OUT_OF_CASE:"));
    }
}
