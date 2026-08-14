import { readDocumentAsMarkdown, type DocumentReadProgress, type DocumentReadResult } from "@/commands/documents"
import { ftsIndexFile } from "@/commands/fts"
import { scanOcrDirectoryStats } from "@/commands/ocr"
import {
  deleteFile,
  fileExists,
  getFileFingerprint,
  listDirectory,
  preprocessFile,
  readFile,
  writeFile,
  type FileFingerprint,
} from "@/commands/fs"
import {
  getOcrBackendIds,
  getOcrCacheExpectation,
  type OcrConfig as OcrAvailabilityConfig,
} from "@/hooks/use-llm-config-for-ocr"
import { createAppError, formatAppErrorDetail, toAppError } from "@/lib/app-error"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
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
export const OCR_CACHE_SCHEMA_VERSION = 3
const LEGACY_OCR_CACHE_SCHEMA_VERSION = 2
export const OCR_CACHE_EXTRACTOR_VERSION = "oxidize-pdf-4.1.0-maotouying-1"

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

type OcrCacheExtractorKind = "native" | "ocr"

interface OcrCacheExtractor {
  kind: OcrCacheExtractorKind
  version: string
  model?: string
  backends?: string[]
}

interface OcrCacheMetadata {
  schemaVersion: number
  sourceRelativePath: string
  sourceFingerprint: FileFingerprint
  extractor: OcrCacheExtractor
  createdAt: string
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

function buildGlobalOcrCacheMetadataPath(casePath: string, absoluteFilePath: string): string {
  return `${buildGlobalOcrCachePath(casePath, absoluteFilePath)}.meta.json`
}

function fingerprintsEqual(
  left: FileFingerprint | null | undefined,
  right: FileFingerprint | null | undefined,
): boolean {
  if (!left || !right) {
    return false
  }
  return (
    typeof left.sizeBytes === "number"
    && typeof left.modifiedNs === "string"
    && typeof left.sha256 === "string"
    && left.sizeBytes === right.sizeBytes
    && left.modifiedNs === right.modifiedNs
    && left.sha256 === right.sha256
  )
}

function isCacheMissError(error: unknown): boolean {
  const appError = toAppError(error)
  return (
    appError.code === "FILE_NOT_FOUND"
    || /\b(?:cache miss|not found|does not exist|no such file)\b/i.test(appError.detail)
  )
}

function normalizeOcrModel(model: string | undefined): string | undefined {
  const normalized = model?.trim()
  return normalized || undefined
}

function nativeCacheExtractor(): OcrCacheExtractor {
  return {
    kind: "native",
    version: OCR_CACHE_EXTRACTOR_VERSION,
  }
}

function normalizeOcrBackends(backends: string[] | undefined): string[] | undefined {
  const normalized = [...new Set((backends ?? []).map((value) => value.trim()).filter(Boolean))].sort()
  return normalized.length > 0 ? normalized : undefined
}

function ocrCacheExtractor(backends: string[] | undefined): OcrCacheExtractor {
  return {
    kind: "ocr",
    version: OCR_CACHE_EXTRACTOR_VERSION,
    backends: normalizeOcrBackends(backends),
  }
}

function getStoredOcrBackends(extractor: OcrCacheExtractor): string[] {
  const explicit = normalizeOcrBackends(extractor.backends)
  if (explicit) {
    return explicit
  }
  const legacyModel = normalizeOcrModel(extractor.model)
  return legacyModel ? [`glm:${legacyModel}`] : []
}

function isValidCacheMetadata(
  metadata: OcrCacheMetadata | null,
  relativeSourcePath: string,
  sourceFingerprint: FileFingerprint,
  expectation: OcrCacheReadExpectation,
): metadata is OcrCacheMetadata {
  if (
    !metadata
    || ![LEGACY_OCR_CACHE_SCHEMA_VERSION, OCR_CACHE_SCHEMA_VERSION].includes(metadata.schemaVersion)
    || metadata.sourceRelativePath !== relativeSourcePath
    || metadata.extractor?.version !== OCR_CACHE_EXTRACTOR_VERSION
    || !fingerprintsEqual(metadata.sourceFingerprint, sourceFingerprint)
  ) {
    return false
  }

  if (metadata.extractor.kind !== "ocr") {
    return true
  }
  const acceptedBackends = normalizeOcrBackends(expectation.ocrBackends)
    ?? (normalizeOcrModel(expectation.ocrModel)
      ? [`glm:${normalizeOcrModel(expectation.ocrModel)}`]
      : undefined)
  if (!acceptedBackends) {
    return true
  }
  const storedBackends = getStoredOcrBackends(metadata.extractor)
  return storedBackends.length > 0
    && storedBackends.every((backend) => acceptedBackends.includes(backend))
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
  const relativeSourcePath = assertCaseRelativePath(casePath, absoluteFilePath)
  const metadata = await awaitWithAbort(
    readJsonFile<OcrCacheMetadata | null>(
      buildGlobalOcrCacheMetadataPath(casePath, absoluteFilePath),
      null,
    ).catch((error) => {
      if (toAppError(error).code === "JSON_PARSE" || isCacheMissError(error)) {
        return null
      }
      throw error
    }),
    signal,
  )
  if (!metadata) {
    return null
  }

  const sourceFingerprint = await awaitWithAbort(getFileFingerprint(absoluteFilePath), signal)
  if (!isValidCacheMetadata(metadata, relativeSourcePath, sourceFingerprint, expectation)) {
    return null
  }

  try {
    const contents = await awaitWithAbort(
      readFile(buildGlobalOcrCachePath(casePath, absoluteFilePath)),
      signal,
    )
    const trimmed = contents.trim()
    return trimmed ? trimmed : null
  } catch (error) {
    if (isCacheMissError(error)) {
      return null
    }
    throw error
  }
}

export async function writeGlobalOcrCache(
  casePath: string,
  absoluteFilePath: string,
  text: string,
  sourceFingerprint: FileFingerprint,
  extractor: OcrCacheExtractor,
): Promise<void> {
  await writeFile(buildGlobalOcrCachePath(casePath, absoluteFilePath), text)
  await writeJsonFile(
    buildGlobalOcrCacheMetadataPath(casePath, absoluteFilePath),
    {
      schemaVersion: OCR_CACHE_SCHEMA_VERSION,
      sourceRelativePath: assertCaseRelativePath(casePath, absoluteFilePath),
      sourceFingerprint,
      extractor,
      createdAt: new Date().toISOString(),
    } satisfies OcrCacheMetadata,
  )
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
  const currentFingerprint = await awaitWithAbort(
    getFileFingerprint(absoluteFilePath),
    options.signal,
  )
  if (!fingerprintsEqual(sourceFingerprint, currentFingerprint)) {
    throw createAppError(
      "FILE_IO",
      "源文件在正文提取期间发生变化，已拒绝写入缓存。",
      { hint: "请等待文件同步或外部编辑完成后重试。" },
    )
  }
  await writeGlobalOcrCache(
    casePath,
    absoluteFilePath,
    normalized,
    currentFingerprint,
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
  if (activeBatch && activeBatch.token !== batch?.token) {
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
  const cachePath = buildGlobalOcrCachePath(casePath, absoluteFilePath)
  const metadataPath = buildGlobalOcrCacheMetadataPath(casePath, absoluteFilePath)
  for (const artifactPath of [cachePath, metadataPath]) {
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

function isPathWithinDirectory(directoryPath: string, targetPath: string): boolean {
  return relativePath(directoryPath, targetPath) !== null
}

async function listGlobalOcrCacheEntries(casePath: string): Promise<GlobalOcrCacheEntry[]> {
  const cacheRoot = joinPath(casePath, ".zhenguo/ocr")
  const entries = flattenFileTree(await listDirectory(cacheRoot).catch(() => [] as FileNode[]))
  const grouped = new Map<string, GlobalOcrCacheEntry>()

  for (const entry of entries) {
    if (entry.is_dir) continue
    const relativeCachePath = relativePath(cacheRoot, entry.path)
    if (relativeCachePath === null) continue
    const normalizedCachePath = normalizePath(relativeCachePath)
    const isMetadata = normalizedCachePath.toLowerCase().endsWith(".txt.meta.json")
    const isBody = normalizedCachePath.toLowerCase().endsWith(".txt")
    if (!isMetadata && !isBody) continue

    const relativeSourcePath = normalizedCachePath.replace(
      isMetadata ? /\.txt\.meta\.json$/i : /\.txt$/i,
      "",
    )
    const current = grouped.get(relativeSourcePath) ?? {
      absoluteCachePath: null,
      absoluteMetadataPath: null,
      relativeSourcePath,
      absoluteSourcePath: joinPath(casePath, relativeSourcePath),
    }
    if (isMetadata) current.absoluteMetadataPath = entry.path
    else current.absoluteCachePath = entry.path
    grouped.set(relativeSourcePath, current)
  }

  return [...grouped.values()]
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

export async function countGlobalOcrCacheEntriesForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<number> {
  return (await listGlobalOcrCacheEntriesForDirectory(casePath, absoluteTargetDir)).length
}

/**
 * 按缓存条目清除目录范围内全部正文与元数据，包括旧 backend、失效指纹和孤儿文件。
 */
export async function clearGlobalOcrCacheForDirectory(
  casePath: string,
  absoluteTargetDir: string,
): Promise<{ deletedCount: number }> {
  const entries = await listGlobalOcrCacheEntriesForDirectory(casePath, absoluteTargetDir)

  for (const entry of entries) {
    for (const artifactPath of [entry.absoluteCachePath, entry.absoluteMetadataPath]) {
      if (artifactPath) {
        await deleteFile(artifactPath).catch((error) => {
          if (!isCacheMissError(error)) throw error
        })
      }
    }
  }

  return { deletedCount: entries.length }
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
  const uncached = await Promise.all(
    files.map(async (file) =>
      (await hasGlobalOcrCache(
        casePath,
        file.absolutePath,
        getOcrCacheExpectation(ocrConfig),
        signal,
      ))
        ? null
        : file,
    ),
  )
  throwIfAborted(signal)

  return uncached.filter((file): file is OcrFileEntry => file !== null)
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
      await ensureSharedOcrText({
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
