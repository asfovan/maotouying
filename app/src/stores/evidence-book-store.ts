import { create } from "zustand"
import { listDirectory, readFile, saveAssistantContent, writeFile } from "@/commands/fs"
import { readDocumentAsMarkdown } from "@/commands/documents"
import {
  addTableEntry as addTableEntryToStore,
  applyPageMap,
  deleteGroup,
  deleteProofItem,
  readEvidenceBook,
  readPageMap,
  removeTableEntry as removeTableEntryFromStore,
  setTableEntries,
  updateEvidenceBookMeta,
  updateProofItemStatus,
  updateTableEntry as updateTableEntryInStore,
  upsertGroup,
  upsertProofItem,
  writePageMap,
} from "@/lib/evidence-book-store"
import { buildEvidenceTableMarkdown } from "@/lib/evidence-export"
import { matchProofItem, type EvidenceMatchDocument } from "@/lib/evidence-matching"
import { formatEvidenceReferences, stripEvidenceFileNames } from "@/lib/evidence-display"
import { getOcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { getFileName, joinPath, normalizePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry, ProofItem } from "@/types/evidence"

export type EvidenceBookPhase =
  | "idle"
  | "setup"
  | "ocr_processing"
  | "ocr_done"
  | "matching"
  | "reviewing"
  | "error"

type ProcessingKind = "ocr" | "matching" | null
type EvidenceBookTab = "book" | "table"

interface StartMatchingOptions {
  groupId?: string
  force?: boolean
}

interface ProgressState {
  done: number
  total: number
  currentFile: string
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

interface EvidenceBookState {
  casePath: string | null
  phase: EvidenceBookPhase
  activeTab: EvidenceBookTab
  previewFile: string | null
  book: EvidenceBook | null
  ocrProgress: ProgressState
  matchProgress: MatchProgressState
  matchLog: MatchLogEntry[]
  matchStartTime: number | null
  matchReport: string | null
  error: string | null
  abortController: AbortController | null
  lastProcessing: ProcessingKind
  lastMatchingTargetGroupId: string | null
}

interface EvidenceBookActions {
  loadBook: (casePath: string) => Promise<void>
  saveMeta: (
    casePath: string,
    patch: Pick<EvidenceBook, "petitioner" | "caseNumber" | "submissionDate">,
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
  startOcr: (casePath: string) => Promise<void>
  startMatching: (casePath: string, options?: StartMatchingOptions) => Promise<void>
  retryLastAction: () => Promise<void>
  cancelProcessing: () => void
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
  ocrProgress: DEFAULT_OCR_PROGRESS,
  matchProgress: DEFAULT_MATCH_PROGRESS,
  matchLog: [],
  matchStartTime: null,
  matchReport: null,
  error: null,
  abortController: null,
  lastProcessing: null,
  lastMatchingTargetGroupId: null,
}

const OCR_EXTENSIONS = new Set(["pdf", "jpg", "jpeg", "png", "docx"])

function formatDateStamp() {
  return new Date().toISOString().slice(0, 10)
}

function getExtension(filePath: string) {
  const fileName = getFileName(filePath)
  const lastDot = fileName.lastIndexOf(".")
  return lastDot >= 0 ? fileName.slice(lastDot + 1).toLowerCase() : ""
}

function buildOcrFilePath(casePath: string, filePath: string) {
  return joinPath(casePath, ".zhenguo/ocr", `${getFileName(filePath)}.txt`)
}

function parseFirstPageNumber(value: string | undefined) {
  if (!value) {
    return null
  }

  const match = value.match(/\d+/)
  if (!match) {
    return null
  }

  const pageNumber = Number(match[0])
  return Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : null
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
    "- 先处理标记为“待补充”的占位条目，补齐证据名称、文件路径和页码。",
    "- 在 evidence/ 中确认文件顺序后，再统一录入页码并回填。",
    "- 如 OCR 文本明显缺失，请先重新执行 OCR 预处理。",
    "",
  ].join("\n")
}

async function listEvidenceFiles(casePath: string) {
  const evidenceDir = joinPath(casePath, "evidence")
  const entries = await listDirectory(evidenceDir)

  return entries
    .filter((entry) => !entry.is_dir && OCR_EXTENSIONS.has(getExtension(entry.path)))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
}

async function loadEvidenceDocuments(casePath: string) {
  const files = await listEvidenceFiles(casePath)
  const documents = await Promise.all(
    files.map(async (file) => {
      const ocrText = await readFile(buildOcrFilePath(casePath, file.path)).catch(() => "")
      return {
        filePath: normalizePath(`evidence/${file.name}`),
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
    const book = await readEvidenceBook(casePath)
    set({
      casePath,
      book,
      phase: getRestingPhase(book, "setup"),
      error: null,
      abortController: null,
      matchReport: buildMatchReportOrNull(book),
      ocrProgress: DEFAULT_OCR_PROGRESS,
      matchProgress: DEFAULT_MATCH_PROGRESS,
      activeTab: get().casePath === casePath ? get().activeTab : "book",
      previewFile: get().casePath === casePath ? get().previewFile : null,
    })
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
    await deleteGroup(casePath, groupId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, "setup") })
  },

  saveProofItem: async (casePath, groupId, draft) => {
    await upsertProofItem(casePath, groupId, draft)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  removeProofItem: async (casePath, groupId, itemId) => {
    await deleteProofItem(casePath, groupId, itemId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, error: null, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  updateTableEntry: async (casePath, groupId, entryId, patch) => {
    const previousEntry =
      get().book?.groups.find((group) => group.id === groupId)?.tableEntries.find((entry) => entry.id === entryId) ??
      null
    const updatedEntry = await updateTableEntryInStore(casePath, groupId, entryId, patch)

    if (
      updatedEntry &&
      (patch.pageNumbers !== undefined || patch.filePaths !== undefined || previousEntry?.filePaths.length)
    ) {
      const pageMap = await readPageMap(casePath)
      const previousFilePaths = previousEntry?.filePaths ?? []
      const nextFilePaths = updatedEntry.filePaths

      previousFilePaths
        .filter((filePath) => !nextFilePaths.includes(filePath))
        .forEach((filePath) => {
          delete pageMap[filePath]
        })

      const pageNumber = parseFirstPageNumber(
        patch.pageNumbers !== undefined ? patch.pageNumbers : updatedEntry.pageNumbers,
      )

      if (pageNumber && nextFilePaths.length > 0) {
        nextFilePaths.forEach((filePath) => {
          pageMap[filePath] = pageNumber
        })
      } else if (patch.pageNumbers !== undefined) {
        nextFilePaths.forEach((filePath) => {
          delete pageMap[filePath]
        })
      }

      await writePageMap(casePath, pageMap)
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
  },

  addTableEntry: async (casePath, groupId, afterEntryId) => {
    await addTableEntryToStore(casePath, groupId, afterEntryId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  removeTableEntry: async (casePath, groupId, entryId) => {
    await removeTableEntryFromStore(casePath, groupId, entryId)
    const book = await readEvidenceBook(casePath)
    useAppStore.getState().bumpDataVersion()
    set({ casePath, book, matchReport: buildMatchReportOrNull(book), phase: getRestingPhase(book, get().phase) })
  },

  startOcr: async (casePath) => {
    const controller = new AbortController()
    const ocrAvailability = getOcrAvailability()

    try {
      if (!ocrAvailability.config) {
        throw new Error(ocrAvailability.message ?? "请先在设置中启用 OCR。")
      }

      const files = await listEvidenceFiles(casePath)
      if (files.length === 0) {
        throw new Error("evidence/ 目录中没有可进行 OCR 的 PDF、JPG、PNG 或 DOCX 文件。")
      }

      set({
        casePath,
        phase: "ocr_processing",
        error: null,
        abortController: controller,
        lastProcessing: "ocr",
        ocrProgress: {
          done: 0,
          total: files.length,
          currentFile: files[0]?.name ?? "",
        },
      })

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
            currentFile: file.name,
          },
        }))

        const result = await readDocumentAsMarkdown(file.path, ocrAvailability.config, {
          onProgress: () => {
            set((state) => ({
              ocrProgress: {
                ...state.ocrProgress,
                currentFile: file.name,
              },
            }))
          },
        })

        await writeFile(
          buildOcrFilePath(casePath, file.path),
          result.markdown.trim() || "（OCR 未提取到可读文本）",
        )

        set((state) => ({
          ocrProgress: {
            ...state.ocrProgress,
            done: index + 1,
            currentFile: file.name,
          },
        }))
      }

      const book = await readEvidenceBook(casePath)
      useAppStore.getState().bumpDataVersion()
      set({
        casePath,
        book,
        phase: "ocr_done",
        abortController: null,
        error: null,
        matchReport: buildMatchReportOrNull(book),
      })
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        set({
          abortController: null,
          phase: "setup",
          error: null,
        })
        return
      }

      set({
        abortController: null,
        phase: "error",
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  startMatching: async (casePath, options = {}) => {
    const currentBook = get().book ?? (await readEvidenceBook(casePath))
    const llmConfig = useAppStore.getState().llmConfig
    const validationError = validateChatLlmConfig(llmConfig)
    const controller = new AbortController()
    const targetGroupId = options.groupId ?? null
    const force = Boolean(options.force)

    try {
      if (validationError) {
        throw new Error(validationError)
      }

      const candidateGroups = targetGroupId
        ? currentBook.groups.filter((group) => group.id === targetGroupId)
        : currentBook.groups
      const candidateProofItemTotal = candidateGroups.reduce((sum, group) => sum + group.proofItems.length, 0)

      if (targetGroupId && candidateGroups.length === 0) {
        throw new Error("未找到目标证据组。")
      }

      const proofItems = candidateGroups.flatMap((group) =>
        group.proofItems
          .filter((item) => shouldMatchProofItem(group, item, force))
          .map((item) => ({ group, item })),
      )

      if (targetGroupId && candidateGroups[0]?.proofItems.length === 0) {
        throw new Error("该证据组还没有证明条目。")
      }

      if (candidateProofItemTotal === 0) {
        throw new Error("请先至少录入一条证明条目。")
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
        throw new Error("尚未找到可用于匹配的 OCR 文本，请先执行 OCR 预处理。")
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

      for (const group of currentBook.groups) {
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
              matchProofItem({ llmConfig, proofItem, group, book: currentBook, documents, signal: controller.signal }).then(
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

          // 批次结束后统一写磁盘状态（串行，避免并发文件冲突）
          for (const { itemId, status } of batchStatusUpdates) {
            await updateProofItemStatus(casePath, group.id, itemId, status)
          }

          // 更新内存状态 + 进度
          set((state) => ({
            matchProgress: {
              ...state.matchProgress,
              done: state.matchProgress.done + batch.length,
              currentLabel: batchLabel,
            },
            book: mutateBook(state.book, (book) => ({
              ...book,
              groups: book.groups.map((bookGroup) => ({
                ...bookGroup,
                proofItems:
                  bookGroup.id === group.id
                    ? bookGroup.proofItems.map((item) => {
                        const update = batchStatusUpdates.find((u) => u.itemId === item.id)
                        return update ? { ...item, status: update.status } : item
                      })
                    : bookGroup.proofItems,
              })),
            })),
          }))
        }

        await setTableEntries(casePath, group.id, nextEntries)
      }

      await applyPageMap(casePath)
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
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        const book = await readEvidenceBook(casePath).catch(() => currentBook)
        set({
          casePath,
          book,
          abortController: null,
          phase: getRestingPhase(book, "setup"),
          matchReport: buildMatchReportOrNull(book),
          error: null,
        })
        return
      }

      set({
        abortController: null,
        phase: "error",
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  retryLastAction: async () => {
    const { casePath, lastProcessing } = get()
    if (!casePath || !lastProcessing) {
      return
    }

    if (lastProcessing === "ocr") {
      await get().startOcr(casePath)
      return
    }

    await get().startMatching(casePath, {
      groupId: get().lastMatchingTargetGroupId ?? undefined,
      force: Boolean(get().lastMatchingTargetGroupId),
    })
  },

  cancelProcessing: () => {
    get().abortController?.abort()
    set({
      abortController: null,
      phase: getRestingPhase(get().book, "setup"),
      error: null,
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
