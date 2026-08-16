//! PDF 页面标记基于 lopdf 0.34.0 的页面树、资源字典和内容流 API。
//! 本地改造点：复制继承资源、扩展页面边界，并在不解码原始图片流的前提下添加顶部/底部标签。

use std::collections::HashSet;

use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};

#[derive(Debug, Clone, Copy)]
pub enum PdfPageLabelAlignment {
    Left { margin: f64 },
    Center,
}

#[derive(Debug, Clone, Copy)]
pub enum PdfPageLabelPosition {
    Top,
    Bottom,
    /// Vertically centred **inside** the original page, without growing it.
    ///
    /// `Top`/`Bottom` add a blank band outside the page content, which an OCR
    /// provider that crops to the content region will discard along with the
    /// marker. A centred label cannot be cropped away, at the cost of sitting
    /// over one line of body text.
    Middle,
}

pub fn add_pdf_page_labels(
    document: &mut Document,
    labels: &[(ObjectId, String)],
    band_height: f64,
    font_size: f64,
    baseline_offset: f64,
    position: PdfPageLabelPosition,
    alignment: PdfPageLabelAlignment,
    font_name: &[u8],
) -> Result<(), String> {
    if labels.is_empty() {
        return Ok(());
    }
    if band_height <= 0.0 || font_size <= 0.0 || baseline_offset < 0.0 {
        return Err("FILE_IO: PDF 页面标记尺寸无效。".to_string());
    }
    if font_name.is_empty() {
        return Err("FILE_IO: PDF 页面标记字体资源名称不能为空。".to_string());
    }

    let font_id = document.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });

    for (page_id, label) in labels {
        ensure_page_font_resource(document, *page_id, font_id, font_name)?;
        // Middle keeps the page geometry untouched; the others add a band.
        let (left, bottom, right, original_top) = match position {
            PdfPageLabelPosition::Middle => get_page_media_box(document, *page_id)?,
            _ => {
                let (left, bottom, right, original_top, _) =
                    expand_page_for_label(document, *page_id, band_height)?;
                (left, bottom, right, original_top)
            }
        };
        let x = match alignment {
            PdfPageLabelAlignment::Left { margin } => left + margin.max(0.0),
            PdfPageLabelAlignment::Center => {
                let page_width = right - left;
                let label_width = estimate_page_label_width(label, font_size);
                left + ((page_width - label_width) / 2.0).max(0.0)
            }
        };
        let y = match position {
            PdfPageLabelPosition::Top => original_top + baseline_offset,
            PdfPageLabelPosition::Bottom => bottom + baseline_offset,
            PdfPageLabelPosition::Middle => bottom + (original_top - bottom) / 2.0,
        };
        // Inside the page the marker can collide with body text and become
        // unreadable to OCR. A white plate behind it keeps it legible; the
        // bands added outside the page need no plate.
        let plate_operations = match position {
            PdfPageLabelPosition::Middle => {
                let label_width = estimate_page_label_width(label, font_size);
                let padding = font_size * 0.4;
                vec![
                    Operation::new("q", vec![]),
                    Operation::new(
                        "rg",
                        vec![Object::Real(1.0), Object::Real(1.0), Object::Real(1.0)],
                    ),
                    Operation::new(
                        "re",
                        vec![
                            Object::Real((x - padding) as f32),
                            Object::Real((y - padding) as f32),
                            Object::Real((label_width + padding * 2.0) as f32),
                            Object::Real((font_size + padding * 2.0) as f32),
                        ],
                    ),
                    Operation::new("f", vec![]),
                    Operation::new("Q", vec![]),
                ]
            }
            _ => Vec::new(),
        };
        let label_content = Content {
            operations: plate_operations
                .into_iter()
                .chain(vec![
                Operation::new("BT", vec![]),
                Operation::new(
                    "Tf",
                    vec![
                        Object::Name(font_name.to_vec()),
                        Object::Real(font_size as f32),
                    ],
                ),
                Operation::new("Td", vec![Object::Real(x as f32), Object::Real(y as f32)]),
                Operation::new("Tj", vec![Object::string_literal(label.as_str())]),
                Operation::new("ET", vec![]),
                ])
                .collect::<Vec<_>>(),
        }
        .encode()
        .map_err(|error| format!("FILE_IO: 生成 PDF 页面标记内容失败：{}", error))?;
        let label_content_id = document.add_object(Object::Stream(Stream::new(
            Dictionary::new(),
            label_content,
        )));
        wrap_page_contents_for_label(document, *page_id, band_height, label_content_id, position)?;
    }

    Ok(())
}

fn expand_page_for_label(
    document: &mut Document,
    page_id: ObjectId,
    band_height: f64,
) -> Result<(f64, f64, f64, f64, f64), String> {
    let (left, bottom, right, top) = get_page_media_box(document, page_id)?;
    let expanded_top = top + band_height;
    set_page_box(
        document,
        page_id,
        "MediaBox",
        left,
        bottom,
        right,
        expanded_top,
    )?;
    set_page_box(
        document,
        page_id,
        "CropBox",
        left,
        bottom,
        right,
        expanded_top,
    )?;
    Ok((left, bottom, right, top, expanded_top))
}

fn wrap_page_contents_for_label(
    document: &mut Document,
    page_id: ObjectId,
    band_height: f64,
    label_content_id: ObjectId,
    position: PdfPageLabelPosition,
) -> Result<(), String> {
    let existing_contents = document.get_page_contents(page_id);
    if matches!(position, PdfPageLabelPosition::Top) {
        let mut contents = Vec::with_capacity(existing_contents.len() + 1);
        contents.push(Object::Reference(label_content_id));
        contents.extend(existing_contents.into_iter().map(Object::Reference));
        let page = document
            .get_dictionary_mut(page_id)
            .map_err(|error| format!("FILE_IO: 写入 PDF 页面内容失败：{}", error))?;
        page.set("Contents", Object::Array(contents));
        return Ok(());
    }

    let translate_content = Content {
        operations: vec![
            Operation::new("q", vec![]),
            Operation::new(
                "cm",
                vec![
                    1.into(),
                    0.into(),
                    0.into(),
                    1.into(),
                    Object::Real(0.0_f32),
                    Object::Real(band_height as f32),
                ],
            ),
        ],
    }
    .encode()
    .map_err(|error| format!("FILE_IO: 生成 PDF 正文平移内容失败：{}", error))?;
    let restore_content = Content {
        operations: vec![Operation::new("Q", vec![])],
    }
    .encode()
    .map_err(|error| format!("FILE_IO: 生成 PDF 正文恢复内容失败：{}", error))?;

    let translate_id = document.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        translate_content,
    )));
    let restore_id = document.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        restore_content,
    )));
    let mut wrapped_contents = Vec::with_capacity(existing_contents.len() + 3);
    wrapped_contents.push(Object::Reference(translate_id));
    wrapped_contents.extend(existing_contents.into_iter().map(Object::Reference));
    wrapped_contents.push(Object::Reference(restore_id));
    wrapped_contents.push(Object::Reference(label_content_id));

    let page = document
        .get_dictionary_mut(page_id)
        .map_err(|error| format!("FILE_IO: 写入 PDF 页面内容失败：{}", error))?;
    page.set("Contents", Object::Array(wrapped_contents));
    Ok(())
}

fn set_page_box(
    document: &mut Document,
    page_id: ObjectId,
    box_name: &str,
    left: f64,
    bottom: f64,
    right: f64,
    top: f64,
) -> Result<(), String> {
    let page = document
        .get_dictionary_mut(page_id)
        .map_err(|error| format!("FILE_IO: 写入 PDF 页面边界失败：{}", error))?;
    page.set(
        box_name,
        vec![
            Object::Real(left as f32),
            Object::Real(bottom as f32),
            Object::Real(right as f32),
            Object::Real(top as f32),
        ],
    );
    Ok(())
}

fn estimate_page_label_width(text: &str, font_size: f64) -> f64 {
    text.chars()
        .map(|character| match character {
            '0'..='9' => font_size * 0.56,
            'A'..='Z' => font_size * 0.67,
            'a'..='z' => font_size * 0.5,
            '/' => font_size * 0.32,
            ' ' => font_size * 0.28,
            '_' | '-' => font_size * 0.56,
            _ => font_size * 0.6,
        })
        .sum()
}

fn ensure_page_font_resource(
    document: &mut Document,
    page_id: ObjectId,
    font_id: ObjectId,
    font_name: &[u8],
) -> Result<(), String> {
    let mut resources =
        inherited_page_dictionary(document, page_id, b"Resources")?.unwrap_or_else(Dictionary::new);
    let mut fonts =
        match resources.get(b"Font").ok() {
            Some(Object::Reference(fonts_id)) => document
                .get_dictionary(*fonts_id)
                .map(Clone::clone)
                .map_err(|error| format!("FILE_IO: 读取 PDF 字体资源失败：{}", error))?,
            Some(Object::Dictionary(fonts)) => fonts.clone(),
            _ => Dictionary::new(),
        };
    fonts.set(font_name, Object::Reference(font_id));
    resources.set("Font", Object::Dictionary(fonts));

    let page = document
        .get_dictionary_mut(page_id)
        .map_err(|error| format!("FILE_IO: 写入 PDF 页面资源失败：{}", error))?;
    page.set("Resources", Object::Dictionary(resources));
    Ok(())
}

fn inherited_page_dictionary(
    document: &Document,
    page_id: ObjectId,
    key: &[u8],
) -> Result<Option<Dictionary>, String> {
    let mut current = Some(page_id);
    let mut visited = HashSet::new();

    while let Some(object_id) = current {
        if !visited.insert(object_id) {
            return Err("FILE_IO: PDF 页面树存在循环引用。".to_string());
        }
        let node = document
            .get_dictionary(object_id)
            .map_err(|error| format!("FILE_IO: 读取 PDF 页面资源失败：{}", error))?;
        if let Ok(value) = node.get(key) {
            let dictionary = match value {
                Object::Reference(resource_id) => document
                    .get_dictionary(*resource_id)
                    .map(Clone::clone)
                    .map_err(|error| format!("FILE_IO: 读取 PDF 继承资源失败：{}", error))?,
                Object::Dictionary(dictionary) => dictionary.clone(),
                _ => {
                    return Err("FILE_IO: PDF 页面资源格式无效。".to_string());
                }
            };
            return Ok(Some(dictionary));
        }
        current = node.get(b"Parent").and_then(Object::as_reference).ok();
    }

    Ok(None)
}

pub fn get_page_media_box(
    document: &Document,
    page_id: ObjectId,
) -> Result<(f64, f64, f64, f64), String> {
    let mut current = Some(page_id);
    let mut visited = HashSet::new();

    while let Some(object_id) = current {
        if !visited.insert(object_id) {
            return Err("FILE_IO: PDF 页面树存在循环引用。".to_string());
        }
        let page = document
            .get_dictionary(object_id)
            .map_err(|error| format!("FILE_IO: 读取 PDF 页面尺寸失败：{}", error))?;

        if let Ok(media_box) = page.get(b"MediaBox").and_then(Object::as_array) {
            if media_box.len() == 4 {
                return Ok((
                    object_to_f64(&media_box[0])?,
                    object_to_f64(&media_box[1])?,
                    object_to_f64(&media_box[2])?,
                    object_to_f64(&media_box[3])?,
                ));
            }
        }

        current = page.get(b"Parent").and_then(Object::as_reference).ok();
    }

    Ok((0.0, 0.0, 595.0, 842.0))
}

fn object_to_f64(object: &Object) -> Result<f64, String> {
    match object {
        Object::Integer(value) => Ok(*value as f64),
        Object::Real(value) => Ok(*value as f64),
        _ => Err("FILE_IO: PDF 页面尺寸格式无效。".to_string()),
    }
}
