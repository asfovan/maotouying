import { readDocumentAsMarkdown, type DocumentReadProgress, type DocumentReadResult } from "@/commands/documents"
import { ftsIndexFile } from "@/commands/fts"
import { deleteFile, fileExists, listDirectory, preprocessFile, readFile, writeFile } from "@/commands/fs"
import type { OcrConfig as OcrAvailabilityConfig } from "@/hooks/use-llm-config-for-ocr"
import { createAppError, formatAppErrorDetail, toAppError } from "@/lib/app-error"
import {
  BATCH_OCR_CANDIDATE_EXTENSIONS,
  getDocumentReadExtension,
  isNativeParseExtension,
  normalizeExtractedDocumentText,
} from "@/lib/document-read-strategy"
import { getFileName, joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

export const OCR_SUPPORTED_EXTENSIONS = new Set(BATCH_OCR_CANDIDATE_EXTENSIONS)
const EMPTY_OCR_TEXT_PLACEHOLDER = "（OCR 未提取到可读文本）"

export interface OcrFileEntry {
  absolutePath: string
  relativePath: string
  name: string
  sizeBytes: number
}

export type SharedOcrOwner =
  | "ocr-cache"
  | "evidence-book"
  | "assistant"
  | "contract-review"
  | "document-desensitization"
  | "file-preview"
  | "print"
  | "timeline"

export type SharedOcrBatchOwner = Extract<SharedOcrOwner, "ocr-cache" | "evidence-book">

export interface SharedOcrBatchHandle {
  token: string
  casePath: string
  owner: SharedOcrBatchOwner
  ownerLabel: string
  scopeLabel: string
  startedAt: number
}

export interface SharedOcrTextResult {
  text: string
  documentResult: DocumentReadResult | null
  fromCache: boolean
}

export interface OcrRunOptions {
  mode: "full" | "incremental"
  signal?: AbortSignal
  onProgress: (state: OcrRunProgress) => void
  batch?: SharedOcrBatchHandle | null
}

export interface OcrRunProgress {
  done: number
  total: number
  currentFile: string
  failures: Array<{ filePath: string; fileName: string; message: string }>
}

export interface OcrDirectoryStats {
  totalFiles: number
  incrementalFiles: number
  cachedFiles: number
  staleCacheFiles: number
}

interface EnsureSharedOcrTextOptions {
  casePath: string
  absoluteFilePath: string
  ocrConfig?: OcrAvailabilityConfig
  owner: SharedOcrOwner
  batch?: SharedOcrBatchHandle | null
  force?: boolean
  preferOcr?: boolean
  emptyTextFallback?: string
  bumpDataVersion?: boolean
  signal?: AbortSignal
  onProgress?: (progress: DocumentReadProgress) => void
}

const SHARED_OCR_BATCH_LABELS: Record<SharedOcrBatchOwner, string> = {
  "ocr-cache": "OCR 文档预处理",
  "evidence-book": "证据册 OCR",
}

const SHARED_OCR_OWNER_LABELS: Record<SharedOcrOwner, string> = {
  "ocr-cache": "OCR 文档预处理",
  "evidence-book": "证据册 OCR",
  assistant: "AI 对话",
  "contract-review": "合同审查",
  "document-desensitization": "文档脱敏",
  "file-preview": "提取正文",
  print: "打印",
  timeline: "时间线",
}

const activeSharedOcrBatches = new Map<string, SharedOcrBatchHandle>()
const pendingSharedOcrReads = new Map<string, Promise<SharedOcrTextResult>>()

function normalizeCaseKey(casePath: string) {
  return normalizePath(casePath)
}

function buildPendingOcrKey(casePath: string, absoluteFilePath: string) {
  return `${normalizeCaseKey(casePath)}::${normalizePath(absoluteFilePath)}`
}

function buildActiveBatchScopeLabel(scopeLabel: string) {
  return scopeLabel.trim() || "当前范围"
}

function buildSharedOcrConflictMessage(activeBatch: SharedOcrBatchHandle, requester: SharedOcrOwner) {
  return `当前正在执行${activeBatch.ownerLabel}（${activeBatch.scopeLabel}）。请等待完成或先取消，再从${SHARED_OCR_OWNER_LABELS[requester]}发起 OCR。`
}

function getFileExtension(filePath: string) {
  const fileName = getFileName(filePath)
  const lastDot = fileName.lastIndexOf(".")
  return lastDot >= 0 ? fileName.slice(lastDot + 1).toLowerCase() : ""
}

function assertCaseRelativePath(casePath: string, absolutePath: string) {
  const nextRelativePath = relativePath(casePath, absolutePath)
  if (nextRelativePath === null) {
    throw createAppError("FILE_IO", "目标文件不在当前案件目录内，无法建立 OCR 缓存。", {
      hint: "请将文件放入当前案件目录后再试。",
    })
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

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error &&
      (error.message === "aborted"
        || error.message.includes("ABORTED")
        || (error as { code?: string }).code === "ABORTED"))
  )
}

export function isOcrSupportedFile(filePath: string): boolean {
  return OCR_SUPPORTED_EXTENSIONS.has(getFileExtension(filePath))
}

export function isOcrConflictErrorMessage(message: string): boolean {
  return message.includes("当前正在执行") && message.includes("发起 OCR")
}

export function getActiveSharedOcrBatch(casePath: string): SharedOcrBatchHandle | null {
  return activeSharedOcrBatches.get(normalizeCaseKey(casePath)) ?? null
}

export function beginSharedOcrBatch(
  casePath: string,
  owner: SharedOcrBatchOwner,
  scopeLabel: string,
): SharedOcrBatchHandle {
  const caseKey = normalizeCaseKey(casePath)
  const activeBatch = activeSharedOcrBatches.get(caseKey)
  if (activeBatch) {
    throw createAppError("INPUT_TOO_HEAVY", buildSharedOcrConflictMessage(activeBatch, owner), {
      hint: "请等待当前任务完成，或先取消正在进行的批处理后再发起。",
    })
  }

  const handle: SharedOcrBatchHandle = {
    token:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `ocr-batch-${Date.now()}`,
    casePath,
    owner,
    ownerLabel: SHARED_OCR_BATCH_LABELS[owner],
    scopeLabel: buildActiveBatchScopeLabel(scopeLabel),
    startedAt: Date.now(),
  }

  activeSharedOcrBatches.set(caseKey, handle)
  return handle
}

export function finishSharedOcrBatch(handle: SharedOcrBatchHandle | null | undefined) {
  if (!handle) {
    return
  }

  const caseKey = normalizeCaseKey(handle.casePath)
  const current = activeSharedOcrBatches.get(caseKey)
  if (current?.token === handle.token) {
    activeSharedOcrBatches.delete(caseKey)
  }
}

export function resetSharedOcrRuntimeForTests() {
  activeSharedOcrBatches.clear()
  pendingSharedOcrReads.clear()
}

export function buildGlobalOcrCachePath(casePath: string, absoluteFilePath: string): string {
  const nextRelativePath = assertCaseRelativePath(casePath, absoluteFilePath)
  if (!nextRelativePath) {
    throw createAppError("FILE_IO", "无法为案件根目录创建 OCR 缓存文件。")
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

export async function persistGlobalOcrCacheArtifact(
  casePath: string,
  absoluteFilePath: string,
  text: string,
  options: {
    reindex?: boolean
    bumpDataVersion?: boolean
    signal?: AbortSignal
  } = {},
): Promise<void> {
  const normalized = text.trim()
  if (!normalized) {
    return
  }

  throwIfAborted(options.signal)
  await writeGlobalOcrCache(casePath, absoluteFilePath, normalized)
  throwIfAborted(options.signal)

  if (options.reindex !== false) {
    await ftsIndexFile(casePath, absoluteFilePath).catch(() => {})
  }
  throwIfAborted(options.signal)

  if (options.bumpDataVersion === true) {
    useAppStore.getState().bumpDataVersion()
  }
}

export async function ensureSharedOcrText(
  options: EnsureSharedOcrTextOptions,
): Promise<SharedOcrTextResult> {
  const {
    casePath,
    absoluteFilePath,
    ocrConfig,
    owner,
    batch = null,
    force = false,
    preferOcr = false,
    emptyTextFallback,
    bumpDataVersion = false,
    signal,
    onProgress,
  } = options

  throwIfAborted(signal)
  if (!force) {
    const cached = await readGlobalOcrCache(casePath, absoluteFilePath)
    throwIfAborted(signal)
    if (cached) {
      return {
        text: cached,
        documentResult: null,
        fromCache: true,
      }
    }
  }

  const pendingKey = buildPendingOcrKey(casePath, absoluteFilePath)
  const existing = pendingSharedOcrReads.get(pendingKey)
  if (existing) {
    throwIfAborted(signal)
    return existing
  }

  const activeBatch = getActiveSharedOcrBatch(casePath)
  if (activeBatch && activeBatch.token !== batch?.token) {
    throw createAppError("INPUT_TOO_HEAVY", buildSharedOcrConflictMessage(activeBatch, owner), {
      hint: "请等待当前任务完成，或先取消正在进行的批处理后再发起。",
    })
  }

  const run = (async () => {
    throwIfAborted(signal)
    if (!force) {
      const cached = await readGlobalOcrCache(casePath, absoluteFilePath)
      throwIfAborted(signal)
      if (cached) {
        return {
          text: cached,
          documentResult: null,
          fromCache: true,
        }
      }
    }

    const extension = getDocumentReadExtension(absoluteFilePath)
    if (isNativeParseExtension(extension)) {
      throwIfAborted(signal)
      const parsed = normalizeExtractedDocumentText(
        await preprocessFile(absoluteFilePath),
        emptyTextFallback,
      )
      throwIfAborted(signal)
      if (!parsed) {
        throw createAppError("FILE_IO", `${extension.toUpperCase()} 原生解析未提取到可读文本。`, {
          hint: "请检查文件是否损坏，或尝试用 Word/WPS 重新另存。",
        })
      }

      await persistGlobalOcrCacheArtifact(casePath, absoluteFilePath, parsed, {
        reindex: true,
        bumpDataVersion,
        ...(signal ? { signal } : {}),
      })
      throwIfAborted(signal)

      return {
        text: parsed,
        documentResult: null,
        fromCache: false,
      }
    }

    if (preferOcr && !ocrConfig) {
      // silent: true ——这条错误用于让调用方走"未启用 OCR"分支,不需要 toast。
      // 设置页 GLM Key 行的红色 ★ + 红字提示已经在源头告知用户;LLM 工具链路里
      // 错误会经 tool_result 让 LLM 用自然语言告诉用户。再叠 toast 是噪声。
      throw createAppError("MISSING_CONFIG", "当前未启用 OCR。", {
        hint: "请到设置中完成 OCR 配置后再试。",
        silent: true,
      })
    }

    const result = await readDocumentAsMarkdown(absoluteFilePath, ocrConfig, {
      onProgress,
      preferOcr,
      ...(signal ? { signal } : {}),
    })
    throwIfAborted(signal)
    const text = normalizeExtractedDocumentText(result.markdown, emptyTextFallback)
    if (!text) {
      throw createAppError("FILE_IO", "提取结果为空。", {
        hint: "请确认文件包含可读文本；若是扫描件，请先启用 OCR。",
      })
    }

    await persistGlobalOcrCacheArtifact(casePath, absoluteFilePath, text, {
      reindex: true,
      bumpDataVersion,
      ...(signal ? { signal } : {}),
    })
    throwIfAborted(signal)

    return {
      text,
      documentResult: result,
      fromCache: false,
    }
  })()

  pendingSharedOcrReads.set(pendingKey, run)

  try {
    return await run
  } finally {
    if (pendingSharedOcrReads.get(pendingKey) === run) {
      pendingSharedOcrReads.delete(pendingKey)
    }
  }
}

/**
 * 删除指定文件的全局 OCR 缓存条目。
 * 若缓存不存在则静默忽略。
 */
export async function deleteGlobalOcrCache(
  casePath: string,
  absoluteFilePath: string,
): Promise<void> {
  const cachePath = buildGlobalOcrCachePath(casePath, absoluteFilePath)
  await deleteFile(cachePath).catch(() => {})
}

/**
 * 清除目录内所有 OCR 候选文件的全局缓存。
 * 若目录为空或缓存文件不存在，静默忽略。
 */
export async function clearGlobalOcrCacheForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<{ deletedCount: number }> {
  const candidates = await listOcrCandidates(absoluteTargetDir, casePath)
  let deletedCount = 0

  for (const file of candidates) {
    const cachePath = buildGlobalOcrCachePath(casePath, file.absolutePath)
    const existed = await hasGlobalOcrCache(casePath, file.absolutePath)
    if (existed) {
      await deleteFile(cachePath).catch(() => {})
      deletedCount += 1
    }
  }

  return { deletedCount }
}

interface GlobalOcrCacheEntry {
  absoluteCachePath: string
  relativeSourcePath: string
  absoluteSourcePath: string
}

function isPathWithinDirectory(directoryPath: string, targetPath: string): boolean {
  return relativePath(directoryPath, targetPath) !== null
}

async function listGlobalOcrCacheEntries(casePath: string): Promise<GlobalOcrCacheEntry[]> {
  const cacheRoot = joinPath(casePath, ".zhenguo/ocr")
  const entries = flattenFileTree(await listDirectory(cacheRoot).catch(() => [] as FileNode[]))

  return entries
    .filter((entry) => !entry.is_dir && entry.name.toLowerCase().endsWith(".txt"))
    .map((entry) => {
      const relativeCachePath = relativePath(cacheRoot, entry.path)
      if (relativeCachePath === null) {
        return null
      }

      const relativeSourcePath = normalizePath(relativeCachePath).replace(/\.txt$/i, "")
      return {
        absoluteCachePath: entry.path,
        relativeSourcePath,
        absoluteSourcePath: joinPath(casePath, relativeSourcePath),
      }
    })
    .filter((entry): entry is GlobalOcrCacheEntry => entry !== null)
}

async function listInvalidGlobalOcrCacheEntriesForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<GlobalOcrCacheEntry[]> {
  const entries = await listGlobalOcrCacheEntries(casePath)
  const scopedEntries = entries.filter((entry) =>
    isPathWithinDirectory(absoluteTargetDir, entry.absoluteSourcePath),
  )
  const invalidEntries = await Promise.all(
    scopedEntries.map(async (entry) =>
      (await fileExists(entry.absoluteSourcePath)) ? null : entry,
    ),
  )

  return invalidEntries.filter((entry): entry is GlobalOcrCacheEntry => entry !== null)
}

/**
 * 清除目录内所有无效 OCR 缓存。
 * 无效缓存指其源文件已不存在，但缓存文件仍残留。
 */
export async function clearInvalidGlobalOcrCacheForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<{ deletedCount: number }> {
  const invalidEntries = await listInvalidGlobalOcrCacheEntriesForDirectory(casePath, absoluteTargetDir)

  for (const entry of invalidEntries) {
    await deleteFile(entry.absoluteCachePath).catch(() => {})
  }

  return { deletedCount: invalidEntries.length }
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
  const staleCacheEntries = await listInvalidGlobalOcrCacheEntriesForDirectory(casePath, targetDir)

  return {
    totalFiles: files.length,
    incrementalFiles: uncached.length,
    cachedFiles,
    staleCacheFiles: staleCacheEntries.length,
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
      await ensureSharedOcrText({
        casePath,
        absoluteFilePath: file.absolutePath,
        ocrConfig,
        owner: "ocr-cache",
        batch: options.batch,
        force: options.mode === "full",
        emptyTextFallback: EMPTY_OCR_TEXT_PLACEHOLDER,
      })
      succeededCount += 1
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }

      failures.push({
        filePath: file.relativePath,
        fileName: file.name,
        message: formatAppErrorDetail(toAppError(error)),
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
