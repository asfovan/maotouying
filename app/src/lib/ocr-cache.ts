import { readDocumentAsMarkdown, type DocumentReadProgress, type DocumentReadResult } from "@/commands/documents"
import { ftsIndexFile } from "@/commands/fts"
import {
  filterUncachedOcrFiles,
  listOcrCacheEntries,
  readOcrCacheText,
  scanOcrDirectoryStats,
  writeOcrCacheText,
} from "@/commands/ocr"
import {
  deleteFile,
  fileExists,
  getFileFingerprint,
  listDirectory,
  pathExists,
  preprocessFile,
  type FileFingerprint,
} from "@/commands/fs"
import {
  getOcrBackendIds,
  getOcrCacheExpectation,
  type OcrConfig as OcrAvailabilityConfig,
} from "@/hooks/use-llm-config-for-ocr"
import { createAppError, formatAppErrorDetail, isAbortError, toAppError } from "@/lib/app-error"
import {
  BATCH_OCR_CANDIDATE_EXTENSIONS,
  getDocumentReadExtension,
  isNativeParseExtension,
  normalizeExtractedDocumentText,
} from "@/lib/document-read-strategy"
import {
  getFileExtension,
  joinPath,
  normalizePath,
  normalizePathForComparison,
  relativePath,
  relativePathForComparison,
} from "@/lib/path-utils"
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

export interface SharedOcrBackgroundReadHandle {
  token: string
  casePath: string
  owner: "assistant"
  ownerLabel: string
  scopeLabel: string
  startedAt: number
}

export interface SharedOcrTextResult {
  text: string
  documentResult: DocumentReadResult | null
  fromCache: boolean
}

export function assertCompleteSharedOcrText(
  result: SharedOcrTextResult | undefined,
  fileLabel = "文档",
): void {
  const documentResult = result?.documentResult
  if (!documentResult || documentResult.complete) return
  const missingPages = documentResult.missingPages ?? []
  const missingLabel = missingPages.length > 0
    ? `第 ${missingPages.join("、")} 页`
    : "部分页面"
  throw createAppError(
    "FILE_IO",
    `${fileLabel}正文未完整提取：${missingLabel}仍缺失。`,
    {
      hint: documentResult.warnings.join("；") || "已保留完成页面，请继续执行正文提取补齐。",
    },
  )
}

interface OcrCacheExtractor {
  kind: "native" | "ocr"
  backends?: string[]
}

interface OcrCacheReadExpectation {
  ocrModel?: string
  ocrBackends?: string[]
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
  detail?: string
  failures: Array<{ filePath: string; fileName: string; message: string }>
}

export interface OcrDirectoryStats {
  totalFiles: number
  incrementalFiles: number
  cachedFiles: number
  staleCacheFiles: number
  durationMs: number
}

export interface EnsureSharedOcrTextOptions {
  casePath: string
  absoluteFilePath: string
  ocrConfig?: OcrAvailabilityConfig
  owner: SharedOcrOwner
  batch?: SharedOcrBatchHandle | null
  backgroundRead?: SharedOcrBackgroundReadHandle | null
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
const activeSharedOcrBackgroundReads = new Map<string, Map<string, SharedOcrBackgroundReadHandle>>()
const pendingSharedOcrReads = new Map<string, Promise<SharedOcrTextResult>>()
const sharedOcrRuntimeListeners = new Set<() => void>()
let sharedOcrRuntimeVersion = 0

function emitSharedOcrRuntimeChange() {
  sharedOcrRuntimeVersion += 1
  for (const listener of sharedOcrRuntimeListeners) listener()
}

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

async function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise
  }

  throwIfAborted(signal)
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (callback: () => void) => {
      if (settled) {
        return
      }
      settled = true
      signal.removeEventListener("abort", handleAbort)
      callback()
    }
    const handleAbort = () => {
      finish(() => reject(new DOMException("OCR cancelled", "AbortError")))
    }

    signal.addEventListener("abort", handleAbort, { once: true })
    promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    )
  })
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

export function getActiveSharedOcrBackgroundReads(
  casePath: string,
): SharedOcrBackgroundReadHandle[] {
  return [...(activeSharedOcrBackgroundReads.get(normalizeCaseKey(casePath))?.values() ?? [])]
    .sort((left, right) => left.startedAt - right.startedAt)
}

export function getSharedOcrRuntimeVersion(): number {
  return sharedOcrRuntimeVersion
}

export function subscribeSharedOcrRuntime(listener: () => void): () => void {
  sharedOcrRuntimeListeners.add(listener)
  return () => sharedOcrRuntimeListeners.delete(listener)
}

function isActiveSharedOcrBackgroundRead(
  casePath: string,
  handle: SharedOcrBackgroundReadHandle | null,
): boolean {
  if (!handle || normalizeCaseKey(handle.casePath) !== normalizeCaseKey(casePath)) return false
  return activeSharedOcrBackgroundReads
    .get(normalizeCaseKey(casePath))
    ?.has(handle.token) === true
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
  emitSharedOcrRuntimeChange()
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
    emitSharedOcrRuntimeChange()
  }
}

export function beginSharedOcrBackgroundRead(
  casePath: string,
  scopeLabel: string,
): SharedOcrBackgroundReadHandle {
  const caseKey = normalizeCaseKey(casePath)
  const handle: SharedOcrBackgroundReadHandle = {
    token:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `ocr-background-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    casePath,
    owner: "assistant",
    ownerLabel: SHARED_OCR_OWNER_LABELS.assistant,
    scopeLabel: buildActiveBatchScopeLabel(scopeLabel),
    startedAt: Date.now(),
  }
  const reads = activeSharedOcrBackgroundReads.get(caseKey) ?? new Map()
  reads.set(handle.token, handle)
  activeSharedOcrBackgroundReads.set(caseKey, reads)
  emitSharedOcrRuntimeChange()
  return handle
}

export function finishSharedOcrBackgroundRead(
  handle: SharedOcrBackgroundReadHandle | null | undefined,
) {
  if (!handle) return
  const caseKey = normalizeCaseKey(handle.casePath)
  const reads = activeSharedOcrBackgroundReads.get(caseKey)
  if (!reads?.delete(handle.token)) return
  if (reads.size === 0) activeSharedOcrBackgroundReads.delete(caseKey)
  emitSharedOcrRuntimeChange()
}

export function resetSharedOcrRuntimeForTests() {
  activeSharedOcrBatches.clear()
  activeSharedOcrBackgroundReads.clear()
  pendingSharedOcrReads.clear()
  emitSharedOcrRuntimeChange()
}

function isCacheMissError(error: unknown): boolean {
  const appError = toAppError(error)
  return (
    appError.code === "FILE_NOT_FOUND"
    || /\b(?:cache miss|not found|does not exist|no such file)\b/i.test(appError.detail)
  )
}

function nativeCacheExtractor(): OcrCacheExtractor {
  return {
    kind: "native",
  }
}

function ocrCacheExtractor(backends: string[] | undefined): OcrCacheExtractor {
  return {
    kind: "ocr",
    backends,
  }
}

export async function hasGlobalOcrCache(
  casePath: string,
  absoluteFilePath: string,
  expectation: OcrCacheReadExpectation = {},
  signal?: AbortSignal,
): Promise<boolean> {
  const cached = await readGlobalOcrCache(casePath, absoluteFilePath, expectation, signal)
  return Boolean(cached)
}

export async function readGlobalOcrCache(
  casePath: string,
  absoluteFilePath: string,
  expectation: OcrCacheReadExpectation = {},
  signal?: AbortSignal,
): Promise<string | null> {
  throwIfAborted(signal)
  assertCaseRelativePath(casePath, absoluteFilePath)
  const cached = await awaitWithAbort(
    readOcrCacheText(casePath, absoluteFilePath, expectation).catch((error) => {
      if (isCacheMissError(error)) return null
      throw error
    }),
    signal,
  )
  return cached?.trim() || null
}

export async function writeGlobalOcrCache(
  casePath: string,
  absoluteFilePath: string,
  text: string,
  sourceFingerprint: FileFingerprint,
  extractor: OcrCacheExtractor,
): Promise<void> {
  assertCaseRelativePath(casePath, absoluteFilePath)
  await writeOcrCacheText({
    casePath,
    absoluteFilePath,
    text,
    expectedFingerprint: sourceFingerprint,
    extractorKind: extractor.kind,
    ocrBackends: extractor.backends,
  })
}

export async function persistGlobalOcrCacheArtifact(
  casePath: string,
  absoluteFilePath: string,
  text: string,
  options: {
    reindex?: boolean
    bumpDataVersion?: boolean
    signal?: AbortSignal
    sourceFingerprint?: FileFingerprint
    extractor?: OcrCacheExtractor
  } = {},
): Promise<void> {
  const normalized = text.trim()
  if (!normalized) {
    return
  }

  throwIfAborted(options.signal)
  const sourceFingerprint = options.sourceFingerprint
    ?? await awaitWithAbort(getFileFingerprint(absoluteFilePath), options.signal)
  await writeGlobalOcrCache(
    casePath,
    absoluteFilePath,
    normalized,
    sourceFingerprint,
    options.extractor ?? nativeCacheExtractor(),
  )
  throwIfAborted(options.signal)

  if (options.reindex !== false) {
    await awaitWithAbort(ftsIndexFile(casePath, absoluteFilePath).catch(() => {}), options.signal)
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
    backgroundRead = null,
    force = false,
    preferOcr = false,
    emptyTextFallback,
    bumpDataVersion = false,
    signal,
    onProgress,
  } = options

  throwIfAborted(signal)
  if (!force) {
    const cached = await readGlobalOcrCache(
      casePath,
      absoluteFilePath,
      getOcrCacheExpectation(ocrConfig),
      signal,
    )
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
  if (existing && !force) {
    return awaitWithAbort(existing, signal)
  }

  const activeBatch = getActiveSharedOcrBatch(casePath)
  if (
    activeBatch
    && activeBatch.token !== batch?.token
    && !isActiveSharedOcrBackgroundRead(casePath, backgroundRead)
  ) {
    throw createAppError("INPUT_TOO_HEAVY", buildSharedOcrConflictMessage(activeBatch, owner), {
      hint: "请等待当前任务完成，或先取消正在进行的批处理后再发起。",
    })
  }

  const run = (async () => {
    throwIfAborted(signal)
    if (!force) {
      const cached = await readGlobalOcrCache(
        casePath,
        absoluteFilePath,
        getOcrCacheExpectation(ocrConfig),
        signal,
      )
      throwIfAborted(signal)
      if (cached) {
        return {
          text: cached,
          documentResult: null,
          fromCache: true,
        }
      }
    }

    const sourceFingerprint = await awaitWithAbort(getFileFingerprint(absoluteFilePath), signal)
    throwIfAborted(signal)
    const extension = getDocumentReadExtension(absoluteFilePath)
    if (isNativeParseExtension(extension)) {
      throwIfAborted(signal)
      const parsed = normalizeExtractedDocumentText(
        await awaitWithAbort(preprocessFile(absoluteFilePath), signal),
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
        sourceFingerprint,
        extractor: nativeCacheExtractor(),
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
      casePath,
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

    if (result.complete) {
      await persistGlobalOcrCacheArtifact(casePath, absoluteFilePath, text, {
        reindex: true,
        bumpDataVersion,
        sourceFingerprint,
        extractor: result.usedOcr
          ? ocrCacheExtractor(result.ocrBackends ?? getOcrBackendIds(ocrConfig))
          : nativeCacheExtractor(),
        ...(signal ? { signal } : {}),
      })
      throwIfAborted(signal)
    }

    return {
      text,
      documentResult: result,
      fromCache: false,
    }
  })()

  pendingSharedOcrReads.set(pendingKey, run)

  try {
    return await awaitWithAbort(run, signal)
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
  const target = normalizePathForComparison(absoluteFilePath)
  const entry = (await listOcrCacheEntries(casePath)).find(
    (candidate) => normalizePathForComparison(candidate.absoluteSourcePath) === target,
  )
  for (const artifactPath of [entry?.absoluteCachePath, entry?.absoluteMetadataPath]) {
    if (!artifactPath) continue
    try {
      await deleteFile(artifactPath)
    } catch (error) {
      if (!isCacheMissError(error)) {
        throw error
      }
    }
  }
}

interface GlobalOcrCacheEntry {
  absoluteCachePath: string | null
  absoluteMetadataPath: string | null
  relativeSourcePath: string
  absoluteSourcePath: string
}

interface PdfProcessingCheckpointEntry {
  absoluteCheckpointPath: string
  relativeSourcePath: string
  absoluteSourcePath: string
}

export interface GlobalOcrCacheClearSummary {
  textCacheCount: number
  checkpointCount: number
  totalCount: number
}

function isPathWithinDirectory(directoryPath: string, targetPath: string): boolean {
  return relativePathForComparison(directoryPath, targetPath) !== null
}

async function listGlobalOcrCacheEntries(casePath: string): Promise<GlobalOcrCacheEntry[]> {
  return listOcrCacheEntries(casePath)
}

async function listGlobalOcrCacheEntriesForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<GlobalOcrCacheEntry[]> {
  const entries = await listGlobalOcrCacheEntries(casePath)
  return entries.filter((entry) =>
    isPathWithinDirectory(absoluteTargetDir, entry.absoluteSourcePath),
  )
}

async function listPdfProcessingCheckpointEntriesForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<PdfProcessingCheckpointEntry[]> {
  assertCaseRelativePath(casePath, absoluteTargetDir)
  const checkpointRoot = joinPath(casePath, ".zhenguo", "pdf-processing")
  // fileExists is false for directories by contract; probing the root with it
  // hid every checkpoint from both the count and the clear.
  if (!(await pathExists(checkpointRoot))) return []
  let nodes: FileNode[]
  try {
    nodes = await listDirectory(checkpointRoot)
  } catch (error) {
    if (isCacheMissError(error)) return []
    throw error
  }

  return flattenFileTree(nodes).flatMap((node) => {
    if (node.is_dir || !/\.pdf\.json$/i.test(node.path)) return []
    const relativeCheckpointPath = relativePath(checkpointRoot, node.path)
    if (relativeCheckpointPath === null || !relativeCheckpointPath.toLowerCase().endsWith(".json")) {
      return []
    }
    const relativeSourcePath = normalizePath(relativeCheckpointPath.slice(0, -".json".length))
    const absoluteSourcePath = joinPath(casePath, relativeSourcePath)
    if (!isPathWithinDirectory(absoluteTargetDir, absoluteSourcePath)) return []
    return [{
      absoluteCheckpointPath: node.path,
      relativeSourcePath,
      absoluteSourcePath,
    }]
  })
}

export async function getGlobalOcrCacheClearSummaryForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<GlobalOcrCacheClearSummary> {
  assertCaseRelativePath(casePath, absoluteTargetDir)
  const [textEntries, checkpointEntries] = await Promise.all([
    listGlobalOcrCacheEntriesForDirectory(casePath, absoluteTargetDir),
    listPdfProcessingCheckpointEntriesForDirectory(casePath, absoluteTargetDir),
  ])
  return {
    textCacheCount: textEntries.length,
    checkpointCount: checkpointEntries.length,
    totalCount: textEntries.length + checkpointEntries.length,
  }
}

export async function countGlobalOcrCacheEntriesForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<number> {
  return (await getGlobalOcrCacheClearSummaryForDirectory(casePath, absoluteTargetDir)).totalCount
}

/**
 * 按缓存条目清除目录范围内全部正文与元数据，包括旧 backend、失效指纹和孤儿文件。
 */
export async function clearGlobalOcrCacheForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<{
  deletedCount: number
  textCacheDeletedCount: number
  checkpointDeletedCount: number
}> {
  assertCaseRelativePath(casePath, absoluteTargetDir)
  const [entries, checkpointEntries] = await Promise.all([
    listGlobalOcrCacheEntriesForDirectory(casePath, absoluteTargetDir),
    listPdfProcessingCheckpointEntriesForDirectory(casePath, absoluteTargetDir),
  ])

  for (const entry of entries) {
    for (const artifactPath of [entry.absoluteCachePath, entry.absoluteMetadataPath]) {
      if (artifactPath) {
        await deleteFile(artifactPath).catch((error) => {
          if (!isCacheMissError(error)) throw error
        })
      }
    }
  }

  for (const entry of checkpointEntries) {
    await deleteFile(entry.absoluteCheckpointPath).catch((error) => {
      if (!isCacheMissError(error)) throw error
    })
  }

  return {
    deletedCount: entries.length + checkpointEntries.length,
    textCacheDeletedCount: entries.length,
    checkpointDeletedCount: checkpointEntries.length,
  }
}

async function listInvalidGlobalOcrCacheEntriesForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<GlobalOcrCacheEntry[]> {
  const entries = await listGlobalOcrCacheEntries(casePath)
  const scopedEntries = entries.filter((entry) =>
    entry.absoluteCachePath !== null
      && isPathWithinDirectory(absoluteTargetDir, entry.absoluteSourcePath),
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
    if (entry.absoluteCachePath) {
      await deleteFile(entry.absoluteCachePath).catch(() => {})
    }
    if (entry.absoluteMetadataPath) {
      await deleteFile(entry.absoluteMetadataPath).catch(() => {})
    }
  }

  return { deletedCount: invalidEntries.length }
}

export async function listOcrCandidates(
  targetDir: string,
  casePath: string,
  signal?: AbortSignal,
): Promise<OcrFileEntry[]> {
  const entries = flattenFileTree(await awaitWithAbort(listDirectory(targetDir), signal))
  throwIfAborted(signal)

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
  ocrConfig?: OcrAvailabilityConfig,
  signal?: AbortSignal,
): Promise<OcrFileEntry[]> {
  throwIfAborted(signal)
  const uncachedPaths = new Set(await awaitWithAbort(
    filterUncachedOcrFiles(
      casePath,
      files,
      getOcrCacheExpectation(ocrConfig),
    ),
    signal,
  ))
  throwIfAborted(signal)
  return files.filter((file) => uncachedPaths.has(file.absolutePath))
}

export async function getOcrDirectoryStats(
  targetDir: string,
  casePath: string,
  ocrConfig?: OcrAvailabilityConfig,
): Promise<OcrDirectoryStats> {
  return scanOcrDirectoryStats(
    casePath,
    targetDir,
    getOcrCacheExpectation(ocrConfig),
  )
}

export async function runOcrCache(
  casePath: string,
  targetDir: string,
  ocrConfig: OcrAvailabilityConfig,
  options: OcrRunOptions,
): Promise<{ succeededCount: number; failures: OcrRunProgress["failures"] }> {
  const candidates = await listOcrCandidates(targetDir, casePath, options.signal)
  throwIfAborted(options.signal)
  const files =
    options.mode === "incremental"
      ? await filterUncachedFiles(candidates, casePath, ocrConfig, options.signal)
      : candidates
  throwIfAborted(options.signal)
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
      detail: "正在读取文件并检查正文缓存...",
      failures: [...failures],
    })

    try {
      const result = await ensureSharedOcrText({
        casePath,
        absoluteFilePath: file.absolutePath,
        ocrConfig,
        owner: "ocr-cache",
        batch: options.batch,
        force: options.mode === "full",
        emptyTextFallback: EMPTY_OCR_TEXT_PLACEHOLDER,
        ...(options.signal ? { signal: options.signal } : {}),
        onProgress: (progress) => options.onProgress({
          done: index,
          total: files.length,
          currentFile: file.relativePath,
          detail: progress.message,
          failures: [...failures],
        }),
      })
      assertCompleteSharedOcrText(result, file.name)
      succeededCount += 1
    } catch (error) {
      if (isAbortError(error)) {
        if (options.signal?.aborted) {
          throw error
        }
        failures.push({
          filePath: file.relativePath,
          fileName: file.name,
          message: "共享 OCR 读取被其他任务取消，可重试。",
        })
      } else {
        failures.push({
          filePath: file.relativePath,
          fileName: file.name,
          message: formatAppErrorDetail(toAppError(error)),
        })
      }
    }

    throwIfAborted(options.signal)

    options.onProgress({
      done: index + 1,
      total: files.length,
      currentFile: file.relativePath,
      detail: undefined,
      failures: [...failures],
    })
  }

  return { succeededCount, failures }
}
