import { getExtension } from "@/lib/ai-tools/shared/common"

const PATCHABLE_TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".csv",
  ".tsv",
  ".html",
  ".htm",
  ".xml",
  ".css",
  ".scss",
  ".less",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".rs",
  ".py",
  ".java",
  ".go",
  ".rb",
  ".php",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".sql",
])

export function isPatchableTextPath(path: string): boolean {
  return PATCHABLE_TEXT_EXTENSIONS.has(getExtension(path).toLowerCase())
}

export function assertPatchableTextPath(path: string): void {
  if (!isPatchableTextPath(path)) {
    throw new Error("UNSUPPORTED_PATCH_FILE_TYPE：文本补丁只允许纯文本文件；PDF、DOCX、XLSX 等必须生成新文件，不能覆盖原件")
  }
}
