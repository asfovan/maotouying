import { listDirectory, readFile, writeFile } from "@/commands/fs"
import { readDocumentAsMarkdown } from "@/commands/documents"
import type { OcrConfig as OcrAvailabilityConfig } from "@/hooks/use-llm-config-for-ocr"
import { getFileName, joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import type { FileNode } from "@/types/case"

export const OCR_SUPPORTED_EXTENSIONS = new Set(["pdf", "docx", "xlsx", "jpg", "jpeg", "png"])

export interface OcrFileEntry {
  absolutePath: string
  relativePath: string
  name: string
  sizeBytes: number
}

export interface OcrRunOptions {
  mode: "full" | "incremental"
  signal?: AbortSignal
  onProgress: (state: OcrRunProgress) => void
}

export interface OcrRunProgress {
  done: number
  total: number
  currentFile: string
  failures: Array<{ fileName: string; message: string }>
}

export interface OcrDirectoryStats {
  totalFiles: number
  incrementalFiles: number
  cachedFiles: number
}

function getFileExtension(filePath: string) {
  const fileName = getFileName(filePath)
  const lastDot = fileName.lastIndexOf(".")
  return lastDot >= 0 ? fileName.slice(lastDot + 1).toLowerCase() : ""
}

function assertCaseRelativePath(casePath: string, absolutePath: string) {
  const nextRelativePath = relativePath(casePath, absolutePath)
  if (nextRelativePath === null) {
    throw new Error("目标文件不在当前案件目录内，无法建立 OCR 缓存。")
  }
  return normalizePath(nextRelativePath).replace(/^\/+/, "")
}

function flattenFileTree(nodes: FileNode[]): FileNode[] {
  const output: FileNode[] = []

  for (const node of nodes) {
    output.push(node)
    if (node.children?.length) {
      output.push(...flattenFileTree(node.children))
    }
  }

  return output
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("OCR cancelled", "AbortError")
  }
}

export function isOcrSupportedFile(filePath: string): boolean {
  return OCR_SUPPORTED_EXTENSIONS.has(getFileExtension(filePath))
}

export function buildGlobalOcrCachePath(casePath: string, absoluteFilePath: string): string {
  const nextRelativePath = assertCaseRelativePath(casePath, absoluteFilePath)
  if (!nextRelativePath) {
    throw new Error("无法为案件根目录创建 OCR 缓存文件。")
  }

  // Canonical shared cache key used by evidence book, OCR preprocessing, and timeline workflows.
  return joinPath(casePath, ".zhenguo/ocr", `${nextRelativePath}.txt`)
}

export async function hasGlobalOcrCache(casePath: string, absoluteFilePath: string): Promise<boolean> {
  const cached = await readGlobalOcrCache(casePath, absoluteFilePath)
  return Boolean(cached)
}

export async function readGlobalOcrCache(
  casePath: string,
  absoluteFilePath: string,
): Promise<string | null> {
  try {
    const contents = await readFile(buildGlobalOcrCachePath(casePath, absoluteFilePath))
    const trimmed = contents.trim()
    return trimmed ? trimmed : null
  } catch {
    return null
  }
}

export async function writeGlobalOcrCache(
  casePath: string,
  absoluteFilePath: string,
  text: string,
): Promise<void> {
  await writeFile(buildGlobalOcrCachePath(casePath, absoluteFilePath), text)
}

export async function listOcrCandidates(
  targetDir: string,
  casePath: string,
): Promise<OcrFileEntry[]> {
  const entries = flattenFileTree(await listDirectory(targetDir))

  return entries
    .filter((entry) => !entry.is_dir && isOcrSupportedFile(entry.path))
    .map((entry) => ({
      absolutePath: entry.path,
      relativePath: assertCaseRelativePath(casePath, entry.path),
      name: entry.name,
      sizeBytes: entry.size ?? 0,
    }))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"))
}

export async function filterUncachedFiles(
  files: OcrFileEntry[],
  casePath: string,
): Promise<OcrFileEntry[]> {
  const uncached = await Promise.all(
    files.map(async (file) =>
      (await hasGlobalOcrCache(casePath, file.absolutePath)) ? null : file,
    ),
  )

  return uncached.filter((file): file is OcrFileEntry => file !== null)
}

export async function getOcrDirectoryStats(
  targetDir: string,
  casePath: string,
): Promise<OcrDirectoryStats> {
  const files = await listOcrCandidates(targetDir, casePath)
  const uncached = await filterUncachedFiles(files, casePath)
  const cachedFiles = Math.max(0, files.length - uncached.length)

  return {
    totalFiles: files.length,
    incrementalFiles: uncached.length,
    cachedFiles,
  }
}

export async function runOcrCache(
  casePath: string,
  targetDir: string,
  ocrConfig: OcrAvailabilityConfig,
  options: OcrRunOptions,
): Promise<{ succeededCount: number; failures: OcrRunProgress["failures"] }> {
  const candidates = await listOcrCandidates(targetDir, casePath)
  const files =
    options.mode === "incremental" ? await filterUncachedFiles(candidates, casePath) : candidates
  const failures: OcrRunProgress["failures"] = []
  let succeededCount = 0

  options.onProgress({
    done: 0,
    total: files.length,
    currentFile: files[0]?.relativePath ?? "",
    failures: [],
  })

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    if (!file) {
      continue
    }

    throwIfAborted(options.signal)

    options.onProgress({
      done: index,
      total: files.length,
      currentFile: file.relativePath,
      failures: [...failures],
    })

    try {
      const result = await readDocumentAsMarkdown(file.absolutePath, ocrConfig)
      await writeGlobalOcrCache(
        casePath,
        file.absolutePath,
        result.markdown.trim() || "（OCR 未提取到可读文本）",
      )
      succeededCount += 1
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error
      }

      failures.push({
        fileName: file.name,
        message: error instanceof Error ? error.message : String(error),
      })
    }

    throwIfAborted(options.signal)

    options.onProgress({
      done: index + 1,
      total: files.length,
      currentFile: file.relativePath,
      failures: [...failures],
    })
  }

  return { succeededCount, failures }
}
