import { create } from "zustand"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"
import { saveAssistantContent } from "@/commands/fs"
import { getPdfPageCount } from "@/commands/documents"
import { createAppError, toAppError } from "@/lib/app-error"
import {
  addTableEntry as addTableEntryToStore,
  applyPageMap,
  checkpointEvidenceMatchBatch,
  cleanupStaleEvidenceReferences,
  deleteGroup,
  deleteProofItem,
  getEvidenceFileSyncStatus,
  type EvidenceFileSyncStatus,
  readEvidenceBook,
  readPageCountMap,
  readPageMap,
  readPageOrder,
  removeTableEntry as removeTableEntryFromStore,
  updateEvidenceBookMeta,
  updateProofItemStatus,
  updateTableEntry as updateTableEntryInStore,
  upsertGroup,
  upsertProofItem,
  writePageCountMap,
  writePageMap,
  writePageOrder,
} from "@/lib/evidence-book-store"
import { buildEvidenceTableMarkdown } from "@/lib/evidence-export"
import { matchProofItem, type EvidenceMatchDocument } from "@/lib/evidence-matching"
import { buildEvidenceOcrFailureMessage } from "@/lib/evidence-processing-errors"
import { formatEvidenceReferences, stripEvidenceFileNames } from "@/lib/evidence-display"
import {
  analyzeEvidenceSources,
  buildEvidencePagination,
  collectEvidencePathsFromBook,
  getEvidenceSourceIssues,
  mergeManualPageOrder,
  normalizeEvidencePathForOrdering,
} from "@/lib/evidence-pagination"
import { getOcrAvailability, getOcrCacheExpectation } from "@/hooks/use-llm-config-for-ocr"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { normalizeLlmAccessError } from "@/lib/llm-access"
import {
  beginSharedOcrBatch,
  ensureSharedOcrText,
  finishSharedOcrBatch,
  filterUncachedFiles,
  isOcrConflictErrorMessage,
  listOcrCandidates,
  readGlobalOcrCache,
  type OcrFileEntry,
} from "@/lib/ocr-cache"
import { joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import {
  beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun,
} from "@/lib/workflow-authorization"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry, ProofItem } from "@/types/evidence"

export type EvidenceBookPhase =
  | "idle"
  | "setup"
  | "ocr_processing"
  | "ocr_done"
  | "matching"
  | "reviewing"
  | "error"

export type OcrProcessingMode = "full" | "incremental"

let evidenceBookLoadGeneration = 0
let authenticationStopNotice: string | null = null
// 认证停止 handler 会同步把 phase 置为 error，phase 守卫因此挡不住旧任务收尾前的重开；
// 用运行标志阻止旧 catch 晚到时覆写新任务状态。
let processingRunActive = false

function consumeAuthenticationStopNotice(): string | null {
  const message = authenticationStopNotice
  authenticationStopNotice = null
  return message
}

type ProcessingKind = "ocr" | "matching" | null
type EvidenceBookTab = "book" | "table" | "catalog" | "pages"

export interface EvidenceOcrStatus {
  totalFiles: number
  cachedFiles: number
  uncachedFiles: number
}

interface StartMatchingOptions {
  groupId?: string
  force?: boolean
}

interface ProgressState {
  done: number
  total: number
  currentFile: string
  detail?: string
}

interface MatchProgressState {
  done: number
  total: number
  currentLabel: string
}

export interface MatchLogEntry {
  label: string
  status: "matched" | "unmatched" | "error"
  name: string
}

interface EvidenceFileBindingTarget {
  groupId: string
  entryId: string
}

interface EvidenceBookState {
  casePath: string | null
  phase: EvidenceBookPhase
  activeTab: EvidenceBookTab
  previewFile: string | null
  book: EvidenceBook | null
  fileSyncStatus: EvidenceFileSyncStatus | null
  pageOrder: string[] | null
  bindingTargetEntry: EvidenceFileBindingTarget | null
  ocrStatus: EvidenceOcrStatus
  ocrProgress: ProgressState
  matchProgress: MatchProgressState
  matchLog: MatchLogEntry[]
  matchStartTime: number | null
  matchReport: string | null
  error: string | null
  abortController: AbortController | null
  lastProcessing: ProcessingKind
  lastOcrMode: OcrProcessingMode
  lastMatchingTargetGroupId: string | null
}

interface ComputePageNumbersOptions {
  silent?: boolean
}

interface EvidenceBookActions {
  loadBook: (casePath: string) => Promise<void>
  saveMeta: (
    casePath: string,
    patch: Pick<EvidenceBook, "headerLeft" | "headerRight">,
  ) => Promise<void>
  saveGroup: (
    casePath: string,
    draft: Omit<EvidenceGroup, "id" | "proofItems" | "tableEntries"> & { id?: string },
  ) => Promise<void>
  removeGroup: (casePath: string, groupId: string) => Promise<void>
  saveProofItem: (
    casePath: string,
    groupId: string,
    draft: Omit<ProofItem, "id" | "status"> & { id?: string },
  ) => Promise<void>
  removeProofItem: (casePath: string, groupId: string, itemId: string) => Promise<void>
  updateTableEntry: (
    casePath: string,
    groupId: string,
    entryId: string,
    patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId">>,
  ) => Promise<void>
  addTableEntry: (casePath: string, groupId: string, afterEntryId: string) => Promise<void>
  removeTableEntry: (casePath: string, groupId: string, entryId: string) => Promise<void>
  startOcr: (casePath: string, options?: { mode?: OcrProcessingMode }) => Promise<void>
  startMatching: (casePath: string, options?: StartMatchingOptions) => Promise<void>
  retryLastAction: () => Promise<void>
  cancelProcessing: () => void
  refreshOcrStatus: (casePath: string) => Promise<EvidenceOcrStatus>
  checkFileSync: (casePath: string) => Promise<void>
  cleanupStaleReferences: (casePath: string) => Promise<void>
  computePageNumbers: (casePath: string, options?: ComputePageNumbersOptions) => Promise<EvidenceBook>
  reorderPages: (casePath: string, newOrder: string[]) => Promise<void>
  resetPageOrder: (casePath: string) => Promise<void>
  setBindingTargetEntry: (target: EvidenceFileBindingTarget | null) => void
  bindEvidenceFileToTarget: (casePath: string, filePath: string) => Promise<void>
  unbindEvidenceFileFromTarget: (casePath: string, filePath: string) => Promise<void>
  exportEvidenceTable: (casePath: string, target: "drafts" | "notes") => Promise<string | null>
  resetForNewCase: (casePath: string) => void
  setActiveTab: (tab: EvidenceBookTab) => void
  setPreviewFile: (path: string | null) => void
}

const DEFAULT_OCR_PROGRESS: ProgressState = {
  done: 0,
  total: 0,
  currentFile: "",
}

const DEFAULT_OCR_STATUS: EvidenceOcrStatus = {
  totalFiles: 0,
  cachedFiles: 0,
  uncachedFiles: 0,
}

const DEFAULT_MATCH_PROGRESS: MatchProgressState = {
  done: 0,
  total: 0,
  currentLabel: "",
}

const DEFAULT_STATE: EvidenceBookState = {
  casePath: null,
  phase: "idle",
  activeTab: "book",
  previewFile: null,
  book: null,
  fileSyncStatus: null,
  pageOrder: null,
  bindingTargetEntry: null,
  ocrStatus: DEFAULT_OCR_STATUS,
  ocrProgress: DEFAULT_OCR_PROGRESS,
  matchProgress: DEFAULT_MATCH_PROGRESS,
  matchLog: [],
  matchStartTime: null,
  matchReport: null,
  error: null,
  abortController: null,
  lastProcessing: null,
  lastOcrMode: "full",
  lastMatchingTargetGroupId: null,
}

function formatDateStamp() {
  return new Date().toISOString().slice(0, 10)
}

function normalizeEvidenceReference(filePath: string, casePath?: string) {
  const normalized = normalizePath(filePath.trim())
  if (!normalized) {
    return ""
  }

  const isAbsolutePath = normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)
  if (casePath && isAbsolutePath) {
    const caseRelativePath = relativePath(casePath, normalized)
    if (caseRelativePath !== null) {
      return normalizeEvidencePathForOrdering(caseRelativePath)
    }
    return ""
  }

  if (isAbsolutePath) {
    return ""
  }

  return normalizeEvidencePathForOrdering(normalized)
}

function normalizeEvidenceReferenceSet(filePaths: string[]) {
  return Array.from(
    new Set(filePaths.map((filePath) => normalizeEvidenceReference(filePath)).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b, "zh-CN"))
}

function hasSameEvidenceReferenceSet(left: string[], right: string[]) {
  const nextLeft = normalizeEvidenceReferenceSet(left)
  const nextRight = normalizeEvidenceReferenceSet(right)

  if (nextLeft.length !== nextRight.length) {
    return false
  }

  return nextLeft.every((filePath, index) => filePath === nextRight[index])
}

function buildEntryNumber(groupNumber: number, proofSequence: number, index: number, total: number) {
  if (total <= 1) {
    return `${groupNumber}.${proofSequence}`
  }

  return `${groupNumber}.${proofSequence}${String.fromCharCode(97 + index)}`
}

function buildMatchReport(book: EvidenceBook) {
  const proofItems = book.groups.flatMap((group) => group.proofItems)
  const total = proofItems.length
  const matched = proofItems.filter((item) => item.status === "matched").length
  const unmatched = proofItems.filter((item) => item.status === "unmatched").length
  const errorCount = proofItems.filter((item) => item.status === "error").length

  return [
    "# 证据册匹配报告",
    "",
    `- 生成时间：${new Date().toLocaleString("zh-CN")}`,
    `- 证据组数：${book.groups.length}`,
    `- 证明条目总数：${total}`,
    `- 已匹配：${matched}`,
    `- 待补充：${unmatched}`,
    `- 错误：${errorCount}`,
    "",
    ...book.groups.flatMap((group) => {
      const groupLines = [
        `## 第 ${group.groupNumber} 组`,
        "",
        `- 证明对象：${group.proves || "未填写"}`,
        `- 证明条目数：${group.proofItems.length}`,
        `- 证据表条目数：${group.tableEntries.length}`,
        "",
      ]

      for (const proofItem of group.proofItems) {
        const entries = group.tableEntries.filter((entry) => entry.proofItemId === proofItem.id)
        const statusLabel =
          proofItem.status === "matched"
            ? "已匹配"
            : proofItem.status === "unmatched"
              ? "待补充"
              : proofItem.status === "error"
                ? "错误"
                : proofItem.status === "processing"
                  ? "处理中"
                  : "待处理"

        groupLines.push(`### ${group.groupNumber}.${proofItem.sequence} ${proofItem.content}`)
        groupLines.push("")
        groupLines.push(`- 状态：${statusLabel}`)

        if (entries.length === 0) {
          groupLines.push("- 匹配结果：未生成证据表条目")
          groupLines.push("")
          continue
        }

        entries.forEach((entry) => {
          groupLines.push(`- ${entry.number} ${entry.name}`)
          groupLines.push(`  文件：${entry.filePaths.length > 0 ? formatEvidenceReferences(entry.filePaths) : "待补充"}`)
          groupLines.push(`  日期：${entry.dates.length > 0 ? entry.dates.join("、") : "—"}`)
          groupLines.push(`  摘要：${stripEvidenceFileNames(entry.content, entry.filePaths) || "未生成摘要"}`)
        })
        groupLines.push("")
      }

      return groupLines
    }),
    "## 操作建议",
    "",
    "- 先处理标记为“待补充”的占位条目，补齐证据名称和文件路径。",
    "- 正文页码会在生成目录或装册时，按当前装册顺序自动计算。",
    "- 如 OCR 文本明显缺失，请先重新执行 OCR 预处理。",
    "",
  ].join("\n")
}

async function listEvidenceFiles(casePath: string): Promise<OcrFileEntry[]> {
  const evidenceDir = joinPath(casePath, "evidence")
  return listOcrCandidates(evidenceDir, casePath).catch(() => [] as OcrFileEntry[])
}

async function readEvidenceOcrStatus(casePath: string): Promise<EvidenceOcrStatus> {
  const allFiles = await listEvidenceFiles(casePath)
  if (allFiles.length === 0) {
    return DEFAULT_OCR_STATUS
  }

  const uncachedFiles = await filterUncachedFiles(
    allFiles,
    casePath,
    getOcrAvailability().config,
  ).catch(() => allFiles)
  const uncachedCount = Math.min(allFiles.length, uncachedFiles.length)
  const cachedCount = Math.max(0, allFiles.length - uncachedCount)

  return {
    totalFiles: allFiles.length,
    cachedFiles: cachedCount,
    uncachedFiles: uncachedCount,
  }
}

function isEvidenceOcrComplete(ocrStatus: EvidenceOcrStatus) {
  return ocrStatus.totalFiles > 0 && ocrStatus.uncachedFiles === 0
}

async function loadEvidenceDocuments(casePath: string) {
  const files = await listEvidenceFiles(casePath)
  const ocrConfig = getOcrAvailability().config
  const documents = await Promise.all(
    files.map(async (file) => {
      const ocrText = (
        await readGlobalOcrCache(
          casePath,
          file.absolutePath,
          getOcrCacheExpectation(ocrConfig),
        )
      ) ?? ""
      return {
        filePath: file.relativePath,
        fileName: file.name,
        ocrText,
      } satisfies EvidenceMatchDocument
    }),
  )

  return documents.filter((document) => document.ocrText.trim())
}

function mutateBook(
  book: EvidenceBook | null,
  updater: (book: EvidenceBook) => EvidenceBook,
) {
  return book ? updater(book) : book
}

function hasEvidenceTableEntries(book: EvidenceBook | null) {
  return Boolean(book?.groups.some((group) => group.tableEntries.length > 0))
}

function buildMatchReportOrNull(book: EvidenceBook | null) {
  return hasEvidenceTableEntries(book) && book ? buildMatchReport(book) : null
}

function assertCanPaginateEvidenceBook(book: EvidenceBook | null) {
  if (!hasEvidenceTableEntries(book)) {
    throw createAppError("MISSING_CONFIG", "请先生成证据表，再进行装册。")
  }
}

function assertCompleteEvidenceSources(
  analysis: ReturnType<typeof analyzeEvidenceSources>,
) {
  const issues = getEvidenceSourceIssues(analysis)
  if (issues.length === 0) {
    return
  }

  throw createAppError("FILE_IO", "证据材料预检未通过，未更新装册页码。", {
    hint: issues.slice(0, 8).map((issue) => `${issue.filePath}（${issue.reason}）`).join("；"),
  })
}

function getRestingPhase(book: EvidenceBook | null, fallback: EvidenceBookPhase = "setup"): EvidenceBookPhase {
  return hasEvidenceTableEntries(book) ? "reviewing" : fallback
}

function getEntriesForProofItem(group: EvidenceGroup, proofItemId: string) {
  return group.tableEntries.filter((entry) => entry.proofItemId === proofItemId)
}

function deriveProofItemStatus(entries: EvidenceTableEntry[]): ProofItem["status"] {
  if (entries.length === 0) {
    return "pending"
  }

  return entries.some((entry) => !entry.isPlaceholder) ? "matched" : "unmatched"
}

function deriveEntryPlaceholderState(
  entry: EvidenceTableEntry,
  patch?: {
    name?: string
    content?: string
    filePaths?: string[]
  },
) {
  const nextName = patch?.name ?? entry.name
  const nextContent = patch?.content ?? entry.content
  const nextFilePaths = patch?.filePaths ?? entry.filePaths

  return !(nextName && nextName !== "待补充" && nextContent.trim() && nextFilePaths.length > 0)
}

function shouldMatchProofItem(group: EvidenceGroup, proofItem: ProofItem, force: boolean) {
  if (force) {
    return true
  }

  const relatedEntries = getEntriesForProofItem(group, proofItem.id)

  if (proofItem.status === "pending" || proofItem.status === "processing" || proofItem.status === "error") {
    return true
  }

  if (proofItem.status === "unmatched") {
    return true
  }

  if (relatedEntries.length === 0) {
    return true
  }

  return !relatedEntries.some((entry) => !entry.isPlaceholder)
}

async function syncProofItemStatusFromTableEntries(casePath: string, groupId: string, proofItemId: string) {
  const book = await readEvidenceBook(casePath)
  const group = book.groups.find((item) => item.id === groupId)
  if (!group) {
    return book
  }

  const status = deriveProofItemStatus(getEntriesForProofItem(group, proofItemId))
  await updateProofItemStatus(casePath, groupId, proofItemId, status)
  return readEvidenceBook(casePath)
}

export const useEvidenceBookStore = create<EvidenceBookState & EvidenceBookActions>((set, get) => ({
  ...DEFAULT_STATE,

  loadBook: async (casePath) => {
    const generation = ++evidenceBookLoadGeneration
    const previous = get()
    set({
      casePath,
      book: null,
      fileSyncStatus: null,
      pageOrder: null,
      bindingTargetEntry: null,
      phase: "idle",
      error: null,
      abortController: null,
      matchReport: null,
      ocrProgress: DEFAULT_OCR_PROGRESS,
      matchProgress: DEFAULT_MATCH_PROGRESS,
      activeTab: previous.casePath === casePath ? previous.activeTab : "book",
      previewFile: previous.casePath === casePath ? previous.previewFile : null,
    })
    const book = await readEvidenceBook(casePath)
    if (generation !== evidenceBookLoadGeneration || get().casePath !== casePath) {
      return
    }
    set({
      book,
      fileSyncStatus: null,
      pageOrder: null,
      bindingTargetEntry: null,
      phase: getRestingPhase(book, "setup"),
      error: null,
      abortController: null,
      matchReport: buildMatchReportOrNull(book),
      ocrProgress: DEFAULT_OCR_PROGRESS,
      matchProgress: DEFAULT_MATCH_PROGRESS,
    })
    void get().refreshOcrStatus(casePath)
    void get().checkFileSync(casePath)
    void (async () => {
      const order = await readPageOrder(casePath)
      if (get().casePath === casePath) {
        set({ pageOrder: order })
      }
    })()
  },

  saveMeta: async (casePath, patch) => {
    const book = await updateEvidenceBookMeta(casePath, patch)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  saveGroup: async (casePath, draft) => {
    await upsertGroup(casePath, draft)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  removeGroup: async (casePath, groupId) => {
    const shouldRefreshFileSync = Boolean(
      get().book?.groups.find((group) => group.id === groupId)?.tableEntries.some((entry) => entry.filePaths.length > 0),
    )
    await deleteGroup(casePath, groupId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, "setup") })
    if (shouldRefreshFileSync) {
      void get().checkFileSync(casePath)
    }
  },

  saveProofItem: async (casePath, groupId, draft) => {
    await upsertProofItem(casePath, groupId, draft)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  removeProofItem: async (casePath, groupId, itemId) => {
    const shouldRefreshFileSync = Boolean(
      get().book?.groups
        .find((group) => group.id === groupId)
        ?.tableEntries.some((entry) => entry.proofItemId === itemId && entry.filePaths.length > 0),
    )
    await deleteProofItem(casePath, groupId, itemId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
    if (shouldRefreshFileSync) {
      void get().checkFileSync(casePath)
    }
  },

  updateTableEntry: async (casePath, groupId, entryId, patch) => {
    const previousEntry =
      get().book?.groups.find((group) => group.id === groupId)?.tableEntries.find((entry) => entry.id === entryId) ??
      null
    const updatedEntry = await updateTableEntryInStore(casePath, groupId, entryId, patch)
    const didFileBindingsChange =
      previousEntry !== null &&
      updatedEntry !== null &&
      patch.filePaths !== undefined &&
      !hasSameEvidenceReferenceSet(previousEntry.filePaths, updatedEntry.filePaths)

    if (updatedEntry && didFileBindingsChange) {
      const [pageMap, pageCountMap, latestBook] = await Promise.all([
        readPageMap(casePath),
        readPageCountMap(casePath),
        readEvidenceBook(casePath),
      ])
      const previousFilePaths = previousEntry?.filePaths ?? []
      const nextFilePaths = updatedEntry.filePaths
      const referencedPaths = new Set(collectEvidencePathsFromBook(latestBook))

      previousFilePaths
        .filter((filePath) => !nextFilePaths.includes(filePath) && !referencedPaths.has(filePath))
        .forEach((filePath) => {
          delete pageMap[filePath]
          delete pageCountMap[filePath]
        })

      await Promise.all([
        writePageMap(casePath, pageMap),
        writePageCountMap(casePath, pageCountMap),
      ])
      await applyPageMap(casePath)
    }

    const book = updatedEntry
      ? await syncProofItemStatusFromTableEntries(casePath, groupId, updatedEntry.proofItemId)
      : await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({
      casePath,
      book,
      matchReport: buildMatchReportOrNull(book),
      phase: getRestingPhase(book, get().phase),
    })
    if (didFileBindingsChange) {
      void get().checkFileSync(casePath)
    }
  },

  addTableEntry: async (casePath, groupId, afterEntryId) => {
    await addTableEntryToStore(casePath, groupId, afterEntryId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  removeTableEntry: async (casePath, groupId, entryId) => {
    const shouldRefreshFileSync = Boolean(
      get().book?.groups
        .find((group) => group.id === groupId)
        ?.tableEntries.find((entry) => entry.id === entryId)?.filePaths.length,
    )
    await removeTableEntryFromStore(casePath, groupId, entryId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
    if (shouldRefreshFileSync) {
      void get().checkFileSync(casePath)
    }
  },

  startOcr: async (casePath, options = {}) => {
    if (
      processingRunActive
      || get().phase === "ocr_processing"
      || get().phase === "matching"
    ) {
      return
    }
    authenticationStopNotice = null
    const controller = new AbortController()
    const ocrAvailability = getOcrAvailability()
    const mode = options.mode ?? "full"
    let succeededCount = 0
    let batch: ReturnType<typeof beginSharedOcrBatch> | null = null
    const releaseBatch = () => {
      if (!batch) return
      const currentBatch = batch
      batch = null
      finishSharedOcrBatch(currentBatch)
    }

    processingRunActive = true
    try {
      if (!ocrAvailability.config) {
        throw createAppError("MISSING_CONFIG", ocrAvailability.message ?? "请先在设置中启用 OCR。")
      }

      const allFiles = await listEvidenceFiles(casePath)
      if (allFiles.length === 0) {
        throw createAppError(
          "MISSING_CONFIG",
          "evidence/ 目录中没有可进行 OCR 的 PDF、JPG、PNG 或 DOCX 文件。",
          { hint: "请先把待 OCR 的证据文件放入 evidence/ 目录后再试。" },
        )
      }

      batch = beginSharedOcrBatch(casePath, "evidence-book", "evidence/")

      const files = mode === "incremental"
        ? await filterUncachedFiles(allFiles, casePath, ocrAvailability.config)
        : allFiles

      if (files.length === 0) {
        const book = await readEvidenceBook(casePath)
        const ocrStatus = await get().refreshOcrStatus(casePath)
        releaseBatch()
        set({
          casePath,
          book,
          phase: isEvidenceOcrComplete(ocrStatus) ? "ocr_done" : getRestingPhase(book, "setup"),
          abortController: null,
          error: null,
          matchReport: buildMatchReportOrNull(book),
          lastProcessing: "ocr",
          lastOcrMode: mode,
          ocrStatus,
          ocrProgress: DEFAULT_OCR_PROGRESS,
        })
        return
      }

      set({
        casePath,
        phase: "ocr_processing",
        error: null,
        abortController: controller,
        lastProcessing: "ocr",
        lastOcrMode: mode,
        ocrProgress: {
          done: 0,
          total: files.length,
          currentFile: files[0]?.relativePath ?? "",
          detail: "正在读取文件并检查正文缓存...",
        },
      })

      const failures: Array<{ fileName: string; message: string }> = []

      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]
        if (!file) {
          continue
        }

        if (controller.signal.aborted) {
          throw new DOMException("OCR cancelled", "AbortError")
        }

        set((state) => ({
          ocrProgress: {
            ...state.ocrProgress,
            currentFile: file.relativePath,
            detail: "正在读取文件并检查正文缓存...",
          },
        }))

        try {
          await ensureSharedOcrText({
            casePath,
            absoluteFilePath: file.absolutePath,
            ocrConfig: ocrAvailability.config,
            owner: "evidence-book",
            batch,
            force: mode === "full",
            emptyTextFallback: "（OCR 未提取到可读文本）",
            signal: controller.signal,
            onProgress: (progress) => {
              set((state) => ({
                ocrProgress: {
                  ...state.ocrProgress,
                  currentFile: file.relativePath,
                  detail: progress.message,
                },
              }))
            },
          })

          if (controller.signal.aborted) {
            throw new DOMException("OCR cancelled", "AbortError")
          }

          succeededCount += 1
        } catch (error) {
          if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
            throw error
          }

          failures.push({
            fileName: file.name,
            message: error instanceof Error ? error.message : String(error),
          })
        }

        set((state) => ({
          ocrProgress: {
            ...state.ocrProgress,
            done: index + 1,
            currentFile: file.relativePath,
            detail: undefined,
          },
        }))
      }

      const book = await readEvidenceBook(casePath)
      const ocrStatus = await get().refreshOcrStatus(casePath)
      if (succeededCount > 0) {
        useAppStore.getState().bumpDataVersion()
      }

      if (failures.length > 0) {
        releaseBatch()
        set({
          casePath,
          book,
          phase: getRestingPhase(book, "setup"),
          abortController: null,
          error: null,
          matchReport: buildMatchReportOrNull(book),
          ocrStatus,
          ocrProgress: DEFAULT_OCR_PROGRESS,
        })

        showToast(
          buildEvidenceOcrFailureMessage({
            attemptedCount: files.length,
            succeededCount,
            failures,
          }),
          "error",
        )
        return
      }

      releaseBatch()
      set({
        casePath,
        book,
        phase: isEvidenceOcrComplete(ocrStatus) ? "ocr_done" : getRestingPhase(book, "setup"),
        abortController: null,
        error: null,
        matchReport: buildMatchReportOrNull(book),
        ocrStatus,
        ocrProgress: DEFAULT_OCR_PROGRESS,
      })
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        const book = await readEvidenceBook(casePath).catch(() => get().book)
        const ocrStatus = await get().refreshOcrStatus(casePath)
        const stopNotice = consumeAuthenticationStopNotice()
        releaseBatch()
        set({
          casePath,
          book,
          abortController: null,
          phase: stopNotice ? "error" : getRestingPhase(book, "setup"),
          error: stopNotice,
          ocrStatus,
        })
        return
      }

      if (isOcrConflictErrorMessage(error instanceof Error ? error.message : String(error))) {
        throw error
      }

      releaseBatch()
      set({
        abortController: null,
        phase: "error",
        error: (() => {
          const appError = toAppError(error)
          return appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail
        })(),
      })
    } finally {
      releaseBatch()
      processingRunActive = false
    }
  },

  startMatching: async (casePath, options = {}) => {
    if (
      processingRunActive
      || get().phase === "ocr_processing"
      || get().phase === "matching"
    ) {
      return
    }
    authenticationStopNotice = null
    const permit = beginWorkflowRun("evidence_book")
    let currentBook = get().book
    const llmConfig = useAppStore.getState().llmConfig
    const validationError = validateChatLlmConfig(llmConfig)
    const controller = new AbortController()
    const releasePermitAbortBinding = bindWorkflowRunPermitToAbortSignal(
      permit,
      controller.signal,
    )
    const targetGroupId = options.groupId ?? null
    const force = Boolean(options.force)

    processingRunActive = true
    try {
      currentBook ??= await readEvidenceBook(casePath)
      const matchingBook = currentBook
      if (validationError) {
        throw createAppError("MISSING_CONFIG", validationError)
      }

      const candidateGroups = targetGroupId
        ? currentBook.groups.filter((group) => group.id === targetGroupId)
        : currentBook.groups
      const candidateProofItemTotal = candidateGroups.reduce((sum, group) => sum + group.proofItems.length, 0)

      if (targetGroupId && candidateGroups.length === 0) {
        throw createAppError("MISSING_CONFIG", "未找到目标证据组。")
      }

      const proofItems = candidateGroups.flatMap((group) =>
        group.proofItems
          .filter((item) => shouldMatchProofItem(group, item, force))
          .map((item) => ({ group, item })),
      )

      if (targetGroupId && candidateGroups[0]?.proofItems.length === 0) {
        throw createAppError("MISSING_CONFIG", "该证据组还没有证明条目。")
      }

      if (candidateProofItemTotal === 0) {
        throw createAppError("MISSING_CONFIG", "请先至少录入一条证明条目。")
      }

      const ocrStatus = await get().refreshOcrStatus(casePath)
      if (ocrStatus.totalFiles === 0) {
        throw createAppError("MISSING_CONFIG", "evidence/ 目录中还没有可进行 OCR 的证据文件。")
      }
      if (!isEvidenceOcrComplete(ocrStatus)) {
        throw createAppError(
          "MISSING_CONFIG",
          `OCR 预处理尚未完成，当前还有 ${ocrStatus.uncachedFiles} 个文件未缓存文本。`,
          { hint: "请先完成 OCR 预处理；否则证据表会匹配不完整、摘要缺失或漏掉证据文件。" },
        )
      }

      if (proofItems.length === 0) {
        const book = await readEvidenceBook(casePath)
        const matchReport = buildMatchReportOrNull(book)
        set({
          casePath,
          book,
          matchReport,
          phase: getRestingPhase(book, get().phase),
          activeTab: "table",
          error: null,
          abortController: null,
          lastProcessing: "matching",
          lastMatchingTargetGroupId: targetGroupId,
        })
        return
      }

      const documents = await loadEvidenceDocuments(casePath)
      if (documents.length === 0) {
        throw createAppError("MISSING_CONFIG", "尚未找到可用于匹配的 OCR 文本。", {
          hint: "请先执行 OCR 预处理后再生成证据表。",
        })
      }

      set({
        casePath,
        phase: "matching",
        error: null,
        abortController: controller,
        lastProcessing: "matching",
        lastMatchingTargetGroupId: targetGroupId,
        matchReport: null,
        matchLog: [],
        matchStartTime: Date.now(),
        matchProgress: {
          done: 0,
          total: proofItems.length,
          currentLabel: `${proofItems[0]?.group.groupNumber ?? 1}.${proofItems[0]?.item.sequence ?? 1}`,
        },
      })

      const CONCURRENCY = 3
      const matchRunId = crypto.randomUUID()
      const processedItemIds = new Set<string>()

      for (const group of matchingBook.groups) {
        const groupItemsToProcess =
          group.id === targetGroupId || !targetGroupId
            ? group.proofItems.filter((item) => shouldMatchProofItem(group, item, group.id === targetGroupId && force))
            : []

        if (groupItemsToProcess.length === 0) {
          continue
        }

        const skippedProofItemIds = new Set(
          group.proofItems
            .filter((item) => !groupItemsToProcess.some((candidate) => candidate.id === item.id))
            .map((item) => item.id),
        )
        const nextEntries: Array<Omit<EvidenceTableEntry, "id"> & { id?: string }> = group.tableEntries
          .filter((entry) => skippedProofItemIds.has(entry.proofItemId))
          .map((entry) => ({ ...entry }))

        // 将整组待处理条目标为 "processing"（仅更新内存状态，不写磁盘）
        set((state) => ({
          book: mutateBook(state.book, (book) => ({
            ...book,
            groups: book.groups.map((bookGroup) => ({
              ...bookGroup,
              proofItems:
                bookGroup.id === group.id
                  ? bookGroup.proofItems.map((item) =>
                      groupItemsToProcess.some((gi) => gi.id === item.id)
                        ? { ...item, status: "processing" as const }
                        : item,
                    )
                  : bookGroup.proofItems,
            })),
          })),
        }))

        for (let i = 0; i < groupItemsToProcess.length; i += CONCURRENCY) {
          if (controller.signal.aborted) {
            throw new DOMException("Matching cancelled", "AbortError")
          }

          const batch = groupItemsToProcess.slice(i, i + CONCURRENCY)
          const batchLabel = batch.map((item) => `${group.groupNumber}.${item.sequence}`).join("、")

          set((state) => ({
            matchProgress: { ...state.matchProgress, currentLabel: batchLabel },
          }))

          const batchResults = await Promise.allSettled(
            batch.map((proofItem) =>
              matchProofItem({
                llmConfig,
                proofItem,
                group,
                book: matchingBook,
                documents,
                signal: controller.signal,
                permit,
              }).then(
                (entries) => {
                  const status = entries.some((e) => !e.isPlaceholder) ? "matched" : "unmatched"
                  const logEntry: MatchLogEntry = {
                    label: `${group.groupNumber}.${proofItem.sequence}`,
                    status,
                    name: proofItem.content,
                  }
                  set((state) => ({ matchLog: [logEntry, ...state.matchLog].slice(0, 12) }))
                  return entries
                },
                (err: unknown) => {
                  const logEntry: MatchLogEntry = {
                    label: `${group.groupNumber}.${proofItem.sequence}`,
                    status: "error",
                    name: err instanceof Error ? err.message : String(err),
                  }
                  set((state) => ({ matchLog: [logEntry, ...state.matchLog].slice(0, 12) }))
                  throw err
                },
              ),
            ),
          )

          // 如果 abort 触发，优先抛出中断
          if (controller.signal.aborted) {
            throw new DOMException("Matching cancelled", "AbortError")
          }

          for (const result of batchResults) {
            if (result.status !== "rejected") continue
            const accessError = normalizeLlmAccessError(result.reason)
            if (accessError) {
              throw accessError
            }
          }

          // 收集结果：写入 nextEntries，记录最终状态
          const batchStatusUpdates: Array<{ itemId: string; status: ProofItem["status"] }> = []

          batchResults.forEach((result, idx) => {
            const proofItem = batch[idx]!
            if (result.status === "fulfilled") {
              const matchedEntries = result.value
              const nextStatus = matchedEntries.some((entry) => !entry.isPlaceholder) ? "matched" : "unmatched"
              batchStatusUpdates.push({ itemId: proofItem.id, status: nextStatus })
              matchedEntries.forEach((entry, entryIdx) => {
                nextEntries.push({
                  proofItemId: proofItem.id,
                  number: buildEntryNumber(group.groupNumber, proofItem.sequence, entryIdx, matchedEntries.length),
                  name: entry.name,
                  dates: entry.dates,
                  content: entry.content,
                  filePaths: entry.filePaths,
                  pageNumbers: undefined,
                  isPlaceholder: entry.isPlaceholder,
                })
              })
            } else {
              batchStatusUpdates.push({ itemId: proofItem.id, status: "error" })
              nextEntries.push({
                proofItemId: proofItem.id,
                number: buildEntryNumber(group.groupNumber, proofItem.sequence, 0, 1),
                name: "待补充",
                dates: [],
                content: `匹配失败：${result.reason instanceof Error ? result.reason.message : String(result.reason)}`,
                filePaths: [],
                pageNumbers: undefined,
                isPlaceholder: true,
              })
            }
          })

          for (const update of batchStatusUpdates) {
            processedItemIds.add(update.itemId)
          }
          const checkpointBook = await checkpointEvidenceMatchBatch(
            casePath,
            group.id,
            nextEntries,
            batchStatusUpdates,
            {
              runId: matchRunId,
              processedItemIds: [...processedItemIds],
              totalItems: proofItems.length,
              complete: processedItemIds.size >= proofItems.length,
              updatedAt: new Date().toISOString(),
            },
            permit,
          )

          // 更新内存状态 + 进度
          set((state) => ({
            matchProgress: {
              ...state.matchProgress,
              done: state.matchProgress.done + batch.length,
              currentLabel: batchLabel,
            },
            book: checkpointBook,
          }))
        }
      }

      await applyPageMap(casePath, permit)
      const book = await readEvidenceBook(casePath)
      const matchReport = buildMatchReportOrNull(book)
      useAppStore.getState().bumpDataVersion()
      set({
        casePath,
        book,
        matchReport,
        phase: getRestingPhase(book, "reviewing"),
        activeTab: "table",
        abortController: null,
        error: null,
      })
      void get().checkFileSync(casePath)
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        const book = await readEvidenceBook(casePath).catch(() => currentBook)
        const stopNotice = consumeAuthenticationStopNotice()
        set({
          casePath,
          book,
          abortController: null,
          phase: stopNotice ? "error" : getRestingPhase(book, "setup"),
          matchReport: buildMatchReportOrNull(book),
          error: stopNotice,
        })
        return
      }

      const accessError = normalizeLlmAccessError(error)
      const book = await readEvidenceBook(casePath).catch(() => currentBook)
      const appError = toAppError(accessError ?? error)

      set({
        casePath,
        book,
        abortController: null,
        phase: "error",
        matchReport: buildMatchReportOrNull(book),
        error: appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail,
      })
      if (accessError) {
        throw accessError
      }
    } finally {
      releasePermitAbortBinding()
      finishWorkflowRun(permit)
      processingRunActive = false
    }
  },

  retryLastAction: async () => {
    const { casePath, lastProcessing, lastOcrMode } = get()
    if (!casePath || !lastProcessing) {
      return
    }

    if (lastProcessing === "ocr") {
      await get().startOcr(casePath, { mode: lastOcrMode })
      return
    }

    await get().startMatching(casePath, {
      groupId: get().lastMatchingTargetGroupId ?? undefined,
      force: Boolean(get().lastMatchingTargetGroupId),
    })
  },

  cancelProcessing: () => {
    get().abortController?.abort()
  },

  refreshOcrStatus: async (casePath) => {
    const ocrStatus = await readEvidenceOcrStatus(casePath).catch(() => DEFAULT_OCR_STATUS)
    if (get().casePath === casePath) {
      set({ ocrStatus })
    }
    return ocrStatus
  },

  checkFileSync: async (casePath) => {
    try {
      const status = await getEvidenceFileSyncStatus(casePath)
      if (get().casePath === casePath) {
        set({ fileSyncStatus: status })
      }
    } catch {
      // 检查失败不阻断主流程
    }
  },

  cleanupStaleReferences: async (casePath) => {
    const cleanedCount = await cleanupStaleEvidenceReferences(casePath)
    if (cleanedCount === 0) {
      showToast("当前没有可清理的失效引用。", "info")
      return
    }

    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({
      casePath,
      book,
      matchReport: buildMatchReportOrNull(book),
      phase: getRestingPhase(book, get().phase),
    })
    await get().checkFileSync(casePath)
    showToast(`已清理 ${cleanedCount} 个失效引用文件。`, "success")
  },

  computePageNumbers: async (casePath, options) => {
    const book = get().book ?? (await readEvidenceBook(casePath))
    assertCanPaginateEvidenceBook(book)
    const availablePaths = (await listEvidenceFiles(casePath)).map((entry) => entry.relativePath)
    const sourceAnalysis = analyzeEvidenceSources(book, availablePaths)
    assertCompleteEvidenceSources(sourceAnalysis)
    if (sourceAnalysis.printablePaths.length === 0) {
      throw createAppError("MISSING_CONFIG", "证据表里还没有绑定可参与装册的文件。")
    }
    const sortedPaths = mergeManualPageOrder(
      get().pageOrder,
      sourceAnalysis.printablePaths,
      collectEvidencePathsFromBook(book),
    )

    const pageCounts = await Promise.all(
      sortedPaths.map((filePath) => getPdfPageCount(joinPath(casePath, filePath))),
    )
    const pagination = buildEvidencePagination(
      sortedPaths,
      Object.fromEntries(
        sortedPaths.map((filePath, index) => [filePath, pageCounts[index] ?? 1]),
      ),
    )

    await Promise.all([
      writePageMap(casePath, pagination.pageMap),
      writePageCountMap(casePath, pagination.pageCountMap),
    ])
    await applyPageMap(casePath)

    const nextBook = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({
      casePath,
      book: nextBook,
      matchReport: buildMatchReportOrNull(nextBook),
      phase: getRestingPhase(nextBook, get().phase),
    })
    if (!options?.silent) {
      showToast(`页码计算完成，共 ${pagination.totalPages} 页。`, "success")
    }
    return nextBook
  },

  reorderPages: async (casePath, newOrder) => {
    const book = get().book ?? (await readEvidenceBook(casePath))
    assertCanPaginateEvidenceBook(book)
    await writePageOrder(casePath, newOrder)
    set({ pageOrder: newOrder })
  },

  resetPageOrder: async (casePath) => {
    const book = get().book ?? (await readEvidenceBook(casePath))
    assertCanPaginateEvidenceBook(book)
    await writePageOrder(casePath, null)
    set({ pageOrder: null })
  },

  setBindingTargetEntry: (bindingTargetEntry) => {
    set({ bindingTargetEntry })
  },

  bindEvidenceFileToTarget: async (casePath, filePath) => {
    const target = get().bindingTargetEntry
    if (!target) {
      throw createAppError("MISSING_CONFIG", "请先在证据表中选择当前目标条目。")
    }

    const book = get().book ?? (await readEvidenceBook(casePath))
    const group = book.groups.find((item) => item.id === target.groupId)
    const entry = group?.tableEntries.find((item) => item.id === target.entryId)

    if (!group || !entry) {
      set({ bindingTargetEntry: null })
      throw createAppError("MISSING_CONFIG", "当前目标条目已不存在，请重新选择。")
    }

    const selectedReference = normalizeEvidenceReference(filePath, casePath)
    if (!selectedReference) {
      throw createAppError("FILE_IO", "无法识别选中的证据文件。")
    }

    let nextFilePaths = entry.filePaths
      .map((entryFilePath) => normalizeEvidenceReference(entryFilePath))
      .filter(Boolean)

    if (!nextFilePaths.includes(selectedReference)) {
      nextFilePaths = [...nextFilePaths, selectedReference]
    }

    nextFilePaths = Array.from(new Set(nextFilePaths))

    await get().updateTableEntry(casePath, group.id, entry.id, {
      filePaths: nextFilePaths,
      isPlaceholder: deriveEntryPlaceholderState(entry, { filePaths: nextFilePaths }),
    })
  },

  unbindEvidenceFileFromTarget: async (casePath, filePath) => {
    const target = get().bindingTargetEntry
    if (!target) {
      throw createAppError("MISSING_CONFIG", "请先在证据表中选择当前目标条目。")
    }

    const book = get().book ?? (await readEvidenceBook(casePath))
    const group = book.groups.find((item) => item.id === target.groupId)
    const entry = group?.tableEntries.find((item) => item.id === target.entryId)

    if (!group || !entry) {
      set({ bindingTargetEntry: null })
      throw createAppError("MISSING_CONFIG", "当前目标条目已不存在，请重新选择。")
    }

    const selectedReference = normalizeEvidenceReference(filePath, casePath)
    if (!selectedReference) {
      throw createAppError("FILE_IO", "无法识别选中的证据文件。")
    }

    const nextFilePaths = entry.filePaths
      .map((entryFilePath) => normalizeEvidenceReference(entryFilePath))
      .filter((item) => item && item !== selectedReference)

    if (hasSameEvidenceReferenceSet(entry.filePaths, nextFilePaths)) {
      return
    }

    await get().updateTableEntry(casePath, group.id, entry.id, {
      filePaths: nextFilePaths,
      isPlaceholder: deriveEntryPlaceholderState(entry, { filePaths: nextFilePaths }),
    })
  },

  exportEvidenceTable: async (casePath, target) => {
    const book = get().book ?? (await readEvidenceBook(casePath))
    if (!hasEvidenceTableEntries(book)) {
      return null
    }

    const markdown = buildEvidenceTableMarkdown(book)
    const savedPath = await saveAssistantContent(
      casePath,
      target,
      `evidence-table-${formatDateStamp()}.md`,
      markdown,
    )

    return savedPath
  },

  resetForNewCase: (casePath) => {
    authenticationStopNotice = null
    get().abortController?.abort()
    set({
      ...DEFAULT_STATE,
      casePath,
      phase: "setup",
    })
  },

  setActiveTab: (activeTab) => set({ activeTab }),
  setPreviewFile: (previewFile) => set({ previewFile }),
}))

registerAuthenticationRuntimeStopHandler((message) => {
  const state = useEvidenceBookStore.getState()
  if (!state.abortController) return
  authenticationStopNotice = message
  state.abortController.abort()
  useEvidenceBookStore.setState({
    abortController: null,
    phase: "error",
    error: message,
  })
})
