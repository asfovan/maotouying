use std::path::Path;
use std::sync::OnceLock;

use crate::commands::fs::atomic_write_bytes;
use serde::{Deserialize, Serialize};
use typst::diag::{FileError, FileResult, SourceDiagnostic};
use typst::foundations::Bytes;
use typst::layout::PagedDocument;
use typst::syntax::{FileId, Source};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};
use typst_kit::fonts::{FontSearcher, FontSlot};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceCatalogBook {
    pub header_left: Option<String>,
    pub header_right: Option<String>,
    #[serde(default)]
    pub groups: Vec<EvidenceCatalogGroup>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceCatalogGroup {
    pub group_number: i64,
    pub proves: String,
    #[serde(default)]
    pub proof_items: Vec<EvidenceCatalogProofItem>,
    #[serde(default)]
    pub table_entries: Vec<EvidenceCatalogEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceCatalogProofItem {
    pub sequence: i64,
    pub content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceCatalogEntry {
    pub number: String,
    pub name: String,
    #[serde(default)]
    pub dates: Vec<String>,
    pub content: String,
    pub page_numbers: Option<String>,
    pub manual_page_numbers: Option<String>,
    #[serde(default)]
    pub is_placeholder: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildEvidenceCatalogPdfResult {
    pub output_path: String,
    pub total_pages: usize,
}

struct CatalogFontCache {
    book: LazyHash<FontBook>,
    fonts: Vec<Font>,
}

struct EvidenceCatalogWorld {
    library: &'static LazyHash<Library>,
    book: &'static LazyHash<FontBook>,
    fonts: &'static [Font],
    source: Source,
}

static TYPST_LIBRARY: OnceLock<LazyHash<Library>> = OnceLock::new();
static FONT_CACHE: OnceLock<CatalogFontCache> = OnceLock::new();

#[tauri::command]
pub async fn build_evidence_catalog_pdf(
    book: EvidenceCatalogBook,
    output_path: String,
) -> Result<BuildEvidenceCatalogPdfResult, String> {
    tauri::async_runtime::spawn_blocking(move || build_evidence_catalog_pdf_sync(book, output_path))
        .await
        .map_err(|error| format!("FILE_IO: 目录 PDF 生成线程失败：{}", error))?
}

fn build_evidence_catalog_pdf_sync(
    book: EvidenceCatalogBook,
    output_path: String,
) -> Result<BuildEvidenceCatalogPdfResult, String> {
    validate_catalog_book(&book)?;
    let source = build_catalog_typst_source(&book);
    let world = EvidenceCatalogWorld {
        library: typst_library(),
        book: &typst_fonts().book,
        fonts: &typst_fonts().fonts,
        source: Source::detached(source),
    };

    let compiled = typst::compile::<PagedDocument>(&world);
    let document = compiled
        .output
        .map_err(|errors| format_typst_diagnostics(&errors))?;
    let total_pages = document.pages.len();
    let pdf_bytes = typst_pdf::pdf(&document, &typst_pdf::PdfOptions::default())
        .map_err(|errors| format_typst_diagnostics(&errors))?;

    atomic_write_bytes(Path::new(&output_path), &pdf_bytes, false, false)
        .map_err(|error| format!("FILE_IO: 保存目录 PDF 失败：{}", error))?;

    Ok(BuildEvidenceCatalogPdfResult {
        output_path,
        total_pages,
    })
}

fn validate_catalog_book(book: &EvidenceCatalogBook) -> Result<(), String> {
    for (group_index, group) in book.groups.iter().enumerate() {
        if group.group_number < 0 {
            return Err(format!(
                "INVALID_ARGUMENT: 第 {} 个证据分组的 groupNumber 不能为负数。",
                group_index + 1
            ));
        }

        for (item_index, item) in group.proof_items.iter().enumerate() {
            if item.sequence < 0 {
                return Err(format!(
                    "INVALID_ARGUMENT: 第 {} 个证据分组的第 {} 个证明项 sequence 不能为负数。",
                    group_index + 1,
                    item_index + 1
                ));
            }
        }
    }

    Ok(())
}

fn typst_library() -> &'static LazyHash<Library> {
    TYPST_LIBRARY.get_or_init(|| LazyHash::new(Library::default()))
}

fn typst_fonts() -> &'static CatalogFontCache {
    FONT_CACHE.get_or_init(load_typst_fonts)
}

fn load_typst_fonts() -> CatalogFontCache {
    let mut searcher = FontSearcher::new();
    let searcher = searcher.include_system_fonts(true);
    let fonts = searcher.search();

    CatalogFontCache {
        book: LazyHash::new(fonts.book),
        fonts: fonts.fonts.iter().filter_map(FontSlot::get).collect(),
    }
}

impl World for EvidenceCatalogWorld {
    fn library(&self) -> &LazyHash<Library> {
        self.library
    }

    fn book(&self) -> &LazyHash<FontBook> {
        self.book
    }

    fn main(&self) -> FileId {
        self.source.id()
    }

    fn source(&self, id: FileId) -> FileResult<Source> {
        if id == self.source.id() {
            Ok(self.source.clone())
        } else {
            Err(FileError::AccessDenied)
        }
    }

    fn file(&self, _id: FileId) -> FileResult<Bytes> {
        Err(FileError::AccessDenied)
    }

    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.get(index).cloned()
    }

    fn today(&self, _offset: Option<i64>) -> Option<typst::foundations::Datetime> {
        None
    }
}

fn build_catalog_typst_source(book: &EvidenceCatalogBook) -> String {
    let header_left =
        typst_string(&normalize_text(book.header_left.as_deref()).unwrap_or_default());
    let header_right =
        typst_string(&normalize_text(book.header_right.as_deref()).unwrap_or_default());

    let group_blocks = book
        .groups
        .iter()
        .enumerate()
        .map(|(index, group)| {
            let proves = typst_string(
                &normalize_text(Some(group.proves.as_str()))
                    .unwrap_or_else(|| "未填写".to_string()),
            );
            let proof_lines = group
                .proof_items
                .iter()
                .map(|item| {
                    let content = normalize_text(Some(item.content.as_str()))
                        .unwrap_or_else(|| "未填写".to_string());
                    let line = typst_string(&format!("{}. {}", item.sequence, content));
                    format!("    \\\n    #text(weight: \"bold\")[#({line})]")
                })
                .collect::<Vec<_>>()
                .join("\n");

            let visible_entries = group
                .table_entries
                .iter()
                .filter(|entry| !entry.is_placeholder)
                .collect::<Vec<_>>();
            let entries_block = if visible_entries.is_empty() {
                "  table.cell(colspan: 4)[暂无目录条目],".to_string()
            } else {
                visible_entries
                    .into_iter()
                    .map(|entry| {
                        let number = typst_string(
                            &normalize_text(Some(entry.number.as_str())).unwrap_or_default(),
                        );
                        let name = typst_string(
                            &normalize_text(Some(entry.name.as_str()))
                                .unwrap_or_else(|| "待补充".to_string()),
                        );
                        let dates = normalize_dates(&entry.dates);
                        let dates_markup = if dates.is_empty() {
                            String::new()
                        } else {
                            let dates = typst_string(&dates);
                            format!("\n    \\\n    #text(size: 9pt)[#({dates})]")
                        };
                        let content = typst_string(
                            &normalize_text(Some(entry.content.as_str()))
                                .unwrap_or_else(|| "—".to_string()),
                        );
                        let page = typst_string(&effective_page_numbers(entry).unwrap_or_default());

                        format!(
                            r#"  [#({number})],
  [
    #({name}){dates_markup}
  ],
  [#({content})],
  [#align(center)[#({page})]],"#
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            };

            let spacing = if index + 1 < book.groups.len() {
                "\n#v(12pt)"
            } else {
                ""
            };

            format!(
                r##"#table(
  columns: (1.7cm, 5.2cm, auto, 2.2cm),
  stroke: 0.6pt + black,
  inset: (x: 6pt, y: 7pt),
  table.header(
    table.cell(fill: rgb("#3B466A"))[
      #align(center)[#text(weight: "bold", fill: white)[编号]]
    ],
    table.cell(fill: rgb("#3B466A"))[
      #align(center)[#text(weight: "bold", fill: white)[证据名称]]
    ],
    table.cell(fill: rgb("#3B466A"))[
      #align(center)[#text(weight: "bold", fill: white)[证据主要内容及证明对象]]
    ],
    table.cell(fill: rgb("#3B466A"))[
      #align(center)[#text(weight: "bold", fill: white)[页码]]
    ],
  ),
  table.cell(colspan: 4)[#align(center)[#text(weight: "bold")[第 {group_number} 组证据]]],
  table.cell(colspan: 4, fill: rgb("#DAE3F3"))[
    #text(weight: "bold")[证明对象：#({proves})]{proof_lines}
  ],
{entries_block}
){spacing}"##,
                group_number = group.group_number,
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n");

    format!(
        r##"#set page(
  paper: "a4",
  margin: (top: 24mm, bottom: 18mm, left: 16mm, right: 16mm),
  header: [
    #set text(size: 9pt)
    #table(
      columns: (1fr, 1fr),
      stroke: none,
      inset: 0pt,
      [#({header_left})],
      [#align(right)[#({header_right})]],
    )
  ],
  numbering: "1 / 1",
  number-align: center + bottom,
)
#set text(font: ("Microsoft YaHei", "微软雅黑"), lang: "zh", size: 10pt)
#set par(justify: false, leading: 1.45em)

#align(center)[
  #text(size: 16pt, weight: "bold")[证据目录]
]

#v(10pt)

{group_blocks}"##,
        header_left = header_left,
        header_right = header_right,
        group_blocks = group_blocks,
    )
}

fn normalize_text(value: Option<&str>) -> Option<String> {
    let normalized = value
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

fn normalize_dates(values: &[String]) -> String {
    values
        .iter()
        .filter_map(|value| normalize_text(Some(value.as_str())))
        .collect::<Vec<_>>()
        .join("、")
}

fn effective_page_numbers(entry: &EvidenceCatalogEntry) -> Option<String> {
    normalize_text(entry.manual_page_numbers.as_deref())
        .or_else(|| normalize_text(entry.page_numbers.as_deref()))
}

fn typst_string(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len() + 2);
    escaped.push('"');

    for ch in value.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => {}
            '\t' => escaped.push_str("\\t"),
            _ => escaped.push(ch),
        }
    }

    escaped.push('"');
    escaped
}

fn format_typst_diagnostics(errors: &[SourceDiagnostic]) -> String {
    if errors.is_empty() {
        return "目录 PDF 生成失败。".to_string();
    }

    errors
        .iter()
        .map(|error| format!("{error:?}"))
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn builds_catalog_pdf_from_minimal_book() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let output_path =
            std::env::temp_dir().join(format!("zhenguo-evidence-catalog-{suffix}.pdf"));
        let output_path_string = output_path.to_string_lossy().into_owned();

        let result = build_evidence_catalog_pdf_sync(sample_book(), output_path_string.clone())
            .expect("catalog pdf should be generated");

        assert_eq!(result.output_path, output_path_string);
        assert!(result.total_pages >= 1);
        assert!(output_path.exists());

        let _ = fs::remove_file(output_path);
    }

    fn sample_book() -> EvidenceCatalogBook {
        EvidenceCatalogBook {
            header_left: Some("（2025）鄂10行终91号".to_string()),
            header_right: Some("汤冬梅".to_string()),
            groups: vec![EvidenceCatalogGroup {
                group_number: 1,
                proves: "申请人已经达到立案和实体审理标准。".to_string(),
                proof_items: vec![
                    EvidenceCatalogProofItem {
                        sequence: 1,
                        content: "申请人与第三人签订商品房买卖合同。".to_string(),
                    },
                    EvidenceCatalogProofItem {
                        sequence: 2,
                        content: "被申请人确认系统中无相关网签信息。".to_string(),
                    },
                ],
                table_entries: vec![
                    EvidenceCatalogEntry {
                        number: "1.1".to_string(),
                        name: "《商品房买卖合同》".to_string(),
                        dates: vec!["2021.9.6".to_string()],
                        content: "合同封面载明合同编号及二维码信息。".to_string(),
                        page_numbers: Some("1-16".to_string()),
                        manual_page_numbers: None,
                        is_placeholder: false,
                    },
                    EvidenceCatalogEntry {
                        number: "1.2".to_string(),
                        name: "《情况说明》".to_string(),
                        dates: vec!["2024.9.13".to_string()],
                        content: "住建局确认系统内无相关网签信息。".to_string(),
                        page_numbers: Some("17".to_string()),
                        manual_page_numbers: None,
                        is_placeholder: false,
                    },
                ],
            }],
        }
    }

    #[test]
    fn placeholder_entries_are_not_rendered() {
        let mut book = sample_book();
        book.groups[0].table_entries[0].is_placeholder = true;

        let source = build_catalog_typst_source(&book);

        assert!(!source.contains("合同封面载明合同编号及二维码信息"));
        assert!(source.contains("住建局确认系统内无相关网签信息"));
    }

    #[test]
    fn rejects_negative_group_and_sequence_numbers_with_error_code() {
        let mut book = sample_book();
        book.groups[0].group_number = -1;
        assert!(validate_catalog_book(&book)
            .expect_err("negative group number should fail")
            .starts_with("INVALID_ARGUMENT:"));

        let mut book = sample_book();
        book.groups[0].proof_items[0].sequence = -1;
        assert!(validate_catalog_book(&book)
            .expect_err("negative proof sequence should fail")
            .starts_with("INVALID_ARGUMENT:"));
    }
}
