#!/usr/bin/env python3
"""Read supported documents and return Markdown as JSON.

Supports:
- PDF / DOCX via markitdown
- JPG / JPEG / PNG via direct OpenAI-compatible vision OCR
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import sys
from pathlib import Path
from typing import Any

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png"}
OCR_MARKER_START = "*[Image OCR]"
OCR_MARKER_END = "[End OCR]*"
IMAGE_OCR_PROMPT = (
    "Extract all text from this image. Return ONLY the extracted text, "
    "maintaining the original layout and reading order. Do not add commentary "
    "or describe the image."
)


def main() -> int:
    configure_stdio()

    parser = argparse.ArgumentParser(description="Convert a document to Markdown JSON.")
    parser.add_argument("--file", required=True, help="Absolute path to the input file")
    parser.add_argument("--base-url", help="OpenAI-compatible API base URL")
    parser.add_argument("--api-key", help="API key for the OCR model")
    parser.add_argument("--model", help="Vision-capable model name")
    args = parser.parse_args()

    file_path = Path(args.file)
    if not file_path.exists():
        print(f"文件不存在：{file_path}", file=sys.stderr)
        return 1
    if not file_path.is_file():
        print(f"路径不是文件：{file_path}", file=sys.stderr)
        return 1

    llm_available = bool(args.base_url and args.model)

    try:
        if file_path.suffix.lower() in IMAGE_EXTENSIONS:
            payload = convert_image(
                file_path=file_path,
                base_url=args.base_url,
                api_key=args.api_key,
                model=args.model,
            )
        else:
            payload = convert_document(
                file_path=file_path,
                base_url=args.base_url,
                api_key=args.api_key,
                model=args.model,
                llm_available=llm_available,
            )
    except ModuleNotFoundError as exc:
        message = str(exc)
        if exc.name == "markitdown":
            message = '未找到 markitdown，请在 Windows 执行：pip install "markitdown[pdf,docx]"'
        elif exc.name == "openai":
            message = "未找到 openai，请在 Windows 执行：pip install openai"
        print(message, file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001
        print(str(exc), file=sys.stderr)
        return 1

    print(json.dumps(payload, ensure_ascii=False))
    return 0


def configure_stdio() -> None:
    for stream_name in ("stdout", "stderr"):
        stream = getattr(sys, stream_name, None)
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            reconfigure(encoding="utf-8", errors="replace")


def convert_document(
    *,
    file_path: Path,
    base_url: str | None,
    api_key: str | None,
    model: str | None,
    llm_available: bool,
) -> dict[str, Any]:
    from markitdown import MarkItDown

    warnings: list[str] = []
    kwargs: dict[str, Any] = {"enable_plugins": False}

    if llm_available:
        try:
            from openai import OpenAI
        except ModuleNotFoundError:
            warnings.append("openai_missing")
        else:
            kwargs = {
                "enable_plugins": True,
                "llm_client": OpenAI(
                    api_key=api_key or None,
                    base_url=base_url or None,
                ),
                "llm_model": model,
            }

    result = MarkItDown(**kwargs).convert(str(file_path))
    markdown = (result.markdown or "").strip()

    if not markdown:
        raise RuntimeError("文档提取结果为空")

    return {
        "markdown": markdown,
        "used_ocr": OCR_MARKER_START in markdown and OCR_MARKER_END in markdown,
        "warnings": warnings,
    }


def convert_image(
    *,
    file_path: Path,
    base_url: str | None,
    api_key: str | None,
    model: str | None,
) -> dict[str, Any]:
    if not base_url or not model:
        raise RuntimeError("当前未配置可用视觉模型，无法提取图片文本")

    from openai import OpenAI

    with file_path.open("rb") as image_file:
        encoded = base64.b64encode(image_file.read()).decode("utf-8")

    mime_type = mimetypes.guess_type(file_path.name)[0] or "image/jpeg"
    data_uri = f"data:{mime_type};base64,{encoded}"

    client = OpenAI(
        api_key=api_key or None,
        base_url=base_url,
    )
    response = client.chat.completions.create(
        model=model,
        messages=[
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": IMAGE_OCR_PROMPT},
                    {"type": "image_url", "image_url": {"url": data_uri}},
                ],
            }
        ],
    )

    content = normalize_message_content(response.choices[0].message.content).strip()
    if not content:
        raise RuntimeError("图片文本提取结果为空")

    return {
        "markdown": content,
        "used_ocr": True,
        "warnings": [],
    }


def normalize_message_content(content: Any) -> str:
    if isinstance(content, str):
        return content

    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, dict):
                text = item.get("text")
                if isinstance(text, str):
                    parts.append(text)
        return "\n".join(parts)

    return ""


if __name__ == "__main__":
    raise SystemExit(main())
