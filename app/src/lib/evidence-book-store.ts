import { listDirectory } from "@/commands/fs"
import { createAppError } from "@/lib/app-error"
import {
  formatPageNumberList,
  normalizePageNumberText,
  resolveManualPageNumbersInput,
} from "@/lib/evidence-page-numbers"
import { nextId, readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import {
  assertWorkflowAction,
  assertWorkflowRunPermit,
  type WorkflowRunPermit,
} from "@/lib/workflow-authorization"
import type { FileNode } from "@/types/case"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry, PageMap, ProofItem } from "@/types/evidence"

interface LegacyEvidenceBookMeta {
  caseNumber?: string
  petitioner?: string
}

const EVIDENCE_BOOK_FILE = ".zhenguo/evidence-book.json"
const PAGE_MAP_FILE = ".zhenguo/page-map.json"
const PAGE_COUNT_FILE = ".zhenguo/page-count.json"
const PAGE_ORDER_FILE = ".zhenguo/page-order.json"

interface EvidenceBookWriteAccess {
  capability?: "prepare" | "mutate"
  permit?: WorkflowRunPermit
}

function assertEvidenceBookWriteAccess(access?: EvidenceBookWriteAccess) {
  if (access?.permit) {
    assertWorkflowRunPermit(access.permit, "evidence_book")
    return
  }
  assertWorkflowAction("evidence_book", access?.capability ?? "mutate")
}

function now() {
  return new Date().toISOString()
}

function getEvidenceBookFilePath(casePath: string) {
  return joinPath(casePath, EVIDENCE_BOOK_FILE)
}

function getPageMapFilePath(casePath: string) {
  return joinPath(casePath, PAGE_MAP_FILE)
}

function getPageCountFilePath(casePath: string) {
  return joinPath(casePath, PAGE_COUNT_FILE)
}

function trimText(value: string | undefined | null) {
  return value?.trim() ?? ""
}

function normalizeDates(values: string[] | undefined) {
  return Array.from(
    new Set(
      (values ?? [])
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  )
}

function normalizeEvidenceFilePath(value: string) {
  const normalized = normalizePath(value.trim().replace(/^\.\//, "")).replace(/^\/+/, "")
  if (!normalized) {
    return ""
  }

  return normalized.startsWith("evidence/") ? normalized : `evidence/${normalized}`
}

function normalizeSource(value: unknown): "自有" | "第三方" | "其他" | undefined {
  if (value === "自有" || value === "第三方" || value === "其他") return value
  return undefined
}

function buildEntryNumber(groupNumber: number, proofSequence: number, index: number, total: number) {
  if (total <= 1) {
    return `${groupNumber}.${proofSequence}`
  }

  return `${groupNumber}.${proofSequence}${String.fromCharCode(97 + index)}`
}

function normalizeProofStatus(status: ProofItem["status"] | undefined): ProofItem["status"] {
  switch (status) {
    case "processing":
    case "matched":
    case "unmatched":
    case "error":
      return status
    default:
      return "pending"
  }
}

function createEmptyEvidenceBook(): EvidenceBook {
  return {
    groups: [],
    updatedAt: now(),
  }
}

function hydrateProofItems(items: ProofItem[] | undefined) {
  const existingIds: string[] = []

  return [...(items ?? [])]
    .sort((a, b) => a.sequence - b.sequence)
    .map((item, index) => {
      const id = trimText(item.id) || nextId("pi", existingIds)
      existingIds.push(id)

      return {
        id,
        sequence: index + 1,
        content: trimText(item.content),
        status: normalizeProofStatus(item.status),
      } satisfies ProofItem
    })
}

function hydrateTableEntries(
  groupNumber: number,
  proofItems: ProofItem[],
  entries: EvidenceTableEntry[] | undefined,
) {
  const existingIds: string[] = []
  const proofOrder = new Map(proofItems.map((item, index) => [item.id, index]))
  const groupedEntries = new Map<string, EvidenceTableEntry[]>()

  for (const entry of [...(entries ?? [])].sort((a, b) => {
    const leftOrder = proofOrder.get(a.proofItemId) ?? Number.MAX_SAFE_INTEGER
    const rightOrder = proofOrder.get(b.proofItemId) ?? Number.MAX_SAFE_INTEGER
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder
    }

    return a.number.localeCompare(b.number, "zh-CN")
  })) {
    if (!proofOrder.has(entry.proofItemId)) {
      continue
    }

    const current = groupedEntries.get(entry.proofItemId) ?? []
    current.push(entry)
    groupedEntries.set(entry.proofItemId, current)
  }

  const normalizedEntries: EvidenceTableEntry[] = []

  for (const proofItem of proofItems) {
    const relatedEntries = groupedEntries.get(proofItem.id) ?? []

    relatedEntries.forEach((entry, index) => {
      const id = trimText(entry.id) || nextId("et", existingIds)
      existingIds.push(id)

      normalizedEntries.push({
        id,
        proofItemId: proofItem.id,
        number: trimText(entry.number) || buildEntryNumber(groupNumber, proofItem.sequence, index, relatedEntries.length),
        name: trimText(entry.name),
        dates: normalizeDates(entry.dates),
        content: trimText(entry.content),
        filePaths: normalizeDates(entry.filePaths).map(normalizeEvidenceFilePath).filter(Boolean),
        pageNumbers: normalizePageNumberText(entry.pageNumbers),
        manualPageNumbers: normalizePageNumberText(entry.manualPageNumbers),
        source: normalizeSource(entry.source),
        isPlaceholder: Boolean(entry.isPlaceholder),
      })
    })
  }

  return normalizedEntries
}

function hydrateGroups(groups: EvidenceGroup[] | undefined) {
  const existingIds: string[] = []

  return [...(groups ?? [])]
    .sort((a, b) => a.groupNumber - b.groupNumber)
    .map((group, index) => {
      const id = trimText(group.id) || nextId("eg", existingIds)
      existingIds.push(id)

      const proofItems = hydrateProofItems(group.proofItems)

      return {
        id,
        groupNumber: index + 1,
        proves: trimText(group.proves),
        proofItems,
        tableEntries: hydrateTableEntries(index + 1, proofItems, group.tableEntries),
      } satisfies EvidenceGroup
    })
}

function hydrateEvidenceBook(book: EvidenceBook | null | undefined): EvidenceBook {
  const legacyBook = book as (EvidenceBook & LegacyEvidenceBookMeta) | null | undefined

  return {
    headerLeft: trimText(book?.headerLeft ?? legacyBook?.caseNumber) || undefined,
    headerRight: trimText(book?.headerRight ?? legacyBook?.petitioner) || undefined,
    groups: hydrateGroups(book?.groups),
    updatedAt: trimText(book?.updatedAt) || now(),
    ...(book?.matchCheckpoint
      && typeof book.matchCheckpoint.runId === "string"
      && Array.isArray(book.matchCheckpoint.processedItemIds)
      ? {
          matchCheckpoint: {
            runId: book.matchCheckpoint.runId,
            processedItemIds: book.matchCheckpoint.processedItemIds
              .filter((id): id is string => typeof id === "string"),
            totalItems: Number(book.matchCheckpoint.totalItems) || 0,
            complete: book.matchCheckpoint.complete === true,
            updatedAt: trimText(book.matchCheckpoint.updatedAt) || now(),
          },
        }
      : {}),
  }
}

function normalizePageMap(map: PageMap | undefined) {
  return Object.fromEntries(
    Object.entries(map ?? {})
      .map(([filePath, pageNumber]) => [normalizeEvidenceFilePath(filePath), Number(pageNumber)] as const)
      .filter(([filePath, pageNumber]) => Boolean(filePath) && Number.isFinite(pageNumber) && pageNumber > 0),
  )
}

function normalizePageCountMap(map: Record<string, number> | undefined) {
  return Object.fromEntries(
    Object.entries(map ?? {})
      .map(([filePath, pageCount]) => [normalizeEvidenceFilePath(filePath), Number(pageCount)] as const)
      .filter(([filePath, pageCount]) => Boolean(filePath) && Number.isFinite(pageCount) && pageCount > 0),
  )
}

function deriveProofItemStatusFromEntries(entries: EvidenceTableEntry[]): ProofItem["status"] {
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
  const nextName = trimText(patch?.name ?? entry.name)
  const nextContent = trimText(patch?.content ?? entry.content)
  const nextFilePaths = patch?.filePaths ?? entry.filePaths

  return !(nextName && nextName !== "待补充" && nextContent && nextFilePaths.length > 0)
}

async function writeHydratedEvidenceBook(
  casePath: string,
  book: EvidenceBook,
  access?: EvidenceBookWriteAccess,
) {
  assertEvidenceBookWriteAccess(access)
  const nextBook = hydrateEvidenceBook({
    ...book,
    updatedAt: now(),
  })
  await writeJsonFile(getEvidenceBookFilePath(casePath), nextBook)
  return nextBook
}

async function updateEvidenceBook(
  casePath: string,
  updater: (book: EvidenceBook) => EvidenceBook,
  access?: EvidenceBookWriteAccess,
) {
  const currentBook = await readEvidenceBook(casePath)
  return writeHydratedEvidenceBook(casePath, updater(currentBook), access)
}

function deriveEntryPageNumbers(
  filePaths: string[],
  pageMap: PageMap,
  pageCountMap: Record<string, number>,
) {
  const allPages: number[] = []

  for (const filePath of filePaths) {
    const normalized = normalizeEvidenceFilePath(filePath)
    const start = pageMap[normalized]
    if (!Number.isFinite(start) || start <= 0) {
      continue
    }

    const count = pageCountMap[normalized] ?? 1
    for (let index = 0; index < count; index += 1) {
      allPages.push(start + index)
    }
  }

  if (allPages.length === 0) {
    return undefined
  }

  return formatPageNumberList(allPages)
}

function migrateEntryPageNumbers(
  entry: EvidenceTableEntry,
  pageMap: PageMap,
  pageCountMap: Record<string, number>,
): EvidenceTableEntry {
  const automaticPageNumbers = deriveEntryPageNumbers(entry.filePaths, pageMap, pageCountMap)

  if (entry.manualPageNumbers) {
    return {
      ...entry,
      pageNumbers: automaticPageNumbers,
      manualPageNumbers: resolveManualPageNumbersInput(entry.manualPageNumbers, automaticPageNumbers),
    }
  }

  if (!entry.pageNumbers) {
    return {
      ...entry,
      pageNumbers: automaticPageNumbers,
    }
  }

  if (!automaticPageNumbers) {
    return {
      ...entry,
      pageNumbers: undefined,
      manualPageNumbers: entry.pageNumbers,
    }
  }

  return {
    ...entry,
    pageNumbers: automaticPageNumbers,
    manualPageNumbers: resolveManualPageNumbersInput(entry.pageNumbers, automaticPageNumbers),
  }
}

export async function readEvidenceBook(casePath: string): Promise<EvidenceBook> {
  const [rawBook, pageMap, pageCountMap] = await Promise.all([
    readJsonFile<EvidenceBook>(getEvidenceBookFilePath(casePath), createEmptyEvidenceBook()),
    readPageMap(casePath),
    readPageCountMap(casePath),
  ])
  const book = hydrateEvidenceBook(rawBook)

  return {
    ...book,
    groups: book.groups.map((group) => ({
      ...group,
      tableEntries: group.tableEntries.map((entry) => migrateEntryPageNumbers(entry, pageMap, pageCountMap)),
    })),
  }
}

export async function writeEvidenceBook(
  casePath: string,
  book: EvidenceBook,
  permit?: WorkflowRunPermit,
): Promise<void> {
  await writeHydratedEvidenceBook(casePath, book, { permit })
}

export async function updateEvidenceBookMeta(
  casePath: string,
  patch: Pick<EvidenceBook, "headerLeft" | "headerRight">,
): Promise<EvidenceBook> {
  return updateEvidenceBook(casePath, (book) => ({
    ...book,
    headerLeft: trimText(patch.headerLeft) || undefined,
    headerRight: trimText(patch.headerRight) || undefined,
  }))
}

export async function upsertGroup(
  casePath: string,
  draft: Omit<EvidenceGroup, "id" | "proofItems" | "tableEntries"> & { id?: string },
): Promise<EvidenceGroup> {
  const nextBook = await updateEvidenceBook(casePath, (book) => {
    const nextGroups = [...book.groups]
    const targetIndex = draft.id ? nextGroups.findIndex((group) => group.id === draft.id) : -1

    if (targetIndex >= 0) {
      const currentGroup = nextGroups[targetIndex]
      const nextProves = trimText(draft.proves)
      const provesChanged = currentGroup?.proves !== nextProves

      nextGroups[targetIndex] = {
        ...currentGroup,
        proves: nextProves,
        proofItems: provesChanged
          ? currentGroup.proofItems.map((item) => ({
              ...item,
              status: "pending" as const,
            }))
          : currentGroup.proofItems,
      }
    } else {
      nextGroups.push({
        id: trimText(draft.id) || nextId("eg", nextGroups.map((group) => group.id)),
        groupNumber: nextGroups.length + 1,
        proves: trimText(draft.proves),
        proofItems: [],
        tableEntries: [],
      })
    }

    return {
      ...book,
      groups: nextGroups,
    }
  })

  const target = draft.id
    ? nextBook.groups.find((group) => group.id === draft.id)
    : nextBook.groups[nextBook.groups.length - 1]

  if (!target) {
    throw createAppError("FILE_IO", "保存证据组失败。", {
      hint: "请重试一次；若仍失败，请检查案件目录权限。",
    })
  }

  return target
}

export async function deleteGroup(casePath: string, groupId: string): Promise<void> {
  await updateEvidenceBook(casePath, (book) => ({
    ...book,
    groups: book.groups.filter((group) => group.id !== groupId),
  }))
}

export async function upsertProofItem(
  casePath: string,
  groupId: string,
  draft: Omit<ProofItem, "id" | "status"> & { id?: string },
): Promise<ProofItem> {
  const nextBook = await updateEvidenceBook(casePath, (book) => ({
    ...book,
    groups: book.groups.map((group) => {
      if (group.id !== groupId) {
        return group
      }

      const nextProofItems = [...group.proofItems]
      const targetIndex = draft.id ? nextProofItems.findIndex((item) => item.id === draft.id) : -1

      if (targetIndex >= 0) {
        const currentItem = nextProofItems[targetIndex]
        const nextContent = trimText(draft.content)

        nextProofItems[targetIndex] = {
          ...currentItem,
          content: nextContent,
          status: currentItem?.content !== nextContent ? "pending" : currentItem.status,
        }
      } else {
        nextProofItems.push({
          id: trimText(draft.id) || nextId("pi", nextProofItems.map((item) => item.id)),
          sequence: nextProofItems.length + 1,
          content: trimText(draft.content),
          status: "pending",
        })
      }

      return {
        ...group,
        proofItems: nextProofItems,
      }
    }),
  }))

  const group = nextBook.groups.find((item) => item.id === groupId)
  const target = draft.id
    ? group?.proofItems.find((item) => item.id === draft.id)
    : group?.proofItems[group.proofItems.length - 1]

  if (!target) {
    throw createAppError("FILE_IO", "保存证明条目失败。", {
      hint: "请重试一次；若仍失败，请检查案件目录权限。",
    })
  }

  return target
}

export async function updateProofItemStatus(
  casePath: string,
  groupId: string,
  itemId: string,
  status: ProofItem["status"],
): Promise<void> {
  await updateEvidenceBook(casePath, (book) => ({
    ...book,
    groups: book.groups.map((group) => ({
      ...group,
      proofItems: group.id === groupId
        ? group.proofItems.map((item) => (item.id === itemId ? { ...item, status } : item))
        : group.proofItems,
    })),
  }))
}

export async function deleteProofItem(casePath: string, groupId: string, itemId: string): Promise<void> {
  await updateEvidenceBook(casePath, (book) => ({
    ...book,
    groups: book.groups.map((group) => {
      if (group.id !== groupId) {
        return group
      }

      return {
        ...group,
        proofItems: group.proofItems.filter((item) => item.id !== itemId),
        tableEntries: group.tableEntries.filter((entry) => entry.proofItemId !== itemId),
      }
    }),
  }))
}

export async function setTableEntries(
  casePath: string,
  groupId: string,
  entries: Array<Omit<EvidenceTableEntry, "id"> & { id?: string }>,
): Promise<EvidenceTableEntry[]> {
  const nextBook = await updateEvidenceBook(casePath, (book) => {
    const existingIds = book.groups.flatMap((group) => group.tableEntries.map((entry) => entry.id))

    return {
      ...book,
      groups: book.groups.map((group) => {
        if (group.id !== groupId) {
          return group
        }

        const nextEntries = entries.map((entry) => {
          const id = trimText(entry.id) || nextId("et", existingIds)
          if (!existingIds.includes(id)) {
            existingIds.push(id)
          }
          return {
            ...entry,
            id,
          }
        })

        return {
          ...group,
          tableEntries: nextEntries,
        }
      }),
    }
  })

  return nextBook.groups.find((group) => group.id === groupId)?.tableEntries ?? []
}

export async function checkpointEvidenceMatchBatch(
  casePath: string,
  groupId: string,
  entries: Array<Omit<EvidenceTableEntry, "id"> & { id?: string }>,
  statusUpdates: Array<{ itemId: string; status: ProofItem["status"] }>,
  checkpoint: NonNullable<EvidenceBook["matchCheckpoint"]>,
  permit: WorkflowRunPermit,
): Promise<EvidenceBook> {
  return updateEvidenceBook(casePath, (book) => {
    const existingIds = book.groups.flatMap((group) =>
      group.tableEntries.map((entry) => entry.id)
    )
    const statusById = new Map(
      statusUpdates.map((update) => [update.itemId, update.status]),
    )

    return {
      ...book,
      matchCheckpoint: checkpoint,
      groups: book.groups.map((group) => {
        if (group.id !== groupId) {
          return group
        }
        const nextEntries = entries.map((entry) => {
          const id = trimText(entry.id) || nextId("et", existingIds)
          if (!existingIds.includes(id)) {
            existingIds.push(id)
          }
          return { ...entry, id }
        })
        return {
          ...group,
          proofItems: group.proofItems.map((item) => {
            const status = statusById.get(item.id)
            return status ? { ...item, status } : item
          }),
          tableEntries: nextEntries,
        }
      }),
    }
  }, { permit })
}

export async function updateTableEntry(
  casePath: string,
  groupId: string,
  entryId: string,
  patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId">>,
): Promise<EvidenceTableEntry | null> {
  const nextBook = await updateEvidenceBook(casePath, (book) => ({
    ...book,
    groups: book.groups.map((group) => {
      if (group.id !== groupId) {
        return group
      }

      return {
        ...group,
        tableEntries: group.tableEntries.map((entry) => {
          if (entry.id !== entryId) {
            return entry
          }

          const nextName = patch.name !== undefined ? trimText(patch.name) : entry.name
          const nextContent = patch.content !== undefined ? trimText(patch.content) : entry.content
          const nextFilePaths = patch.filePaths !== undefined
            ? patch.filePaths.map(normalizeEvidenceFilePath).filter(Boolean)
            : entry.filePaths
          const shouldRecomputePlaceholder =
            patch.name !== undefined || patch.content !== undefined || patch.filePaths !== undefined

          return {
            ...entry,
            number: patch.number !== undefined ? (trimText(patch.number) || entry.number) : entry.number,
            name: nextName,
            dates: patch.dates ? normalizeDates(patch.dates) : entry.dates,
            content: nextContent,
            filePaths: nextFilePaths,
            pageNumbers:
              'pageNumbers' in patch ? normalizePageNumberText(patch.pageNumbers) : entry.pageNumbers,
            manualPageNumbers:
              'manualPageNumbers' in patch
                ? normalizePageNumberText(patch.manualPageNumbers)
                : entry.manualPageNumbers,
            source: 'source' in patch ? patch.source : entry.source,
            isPlaceholder: shouldRecomputePlaceholder
              ? deriveEntryPlaceholderState(entry, {
                  name: nextName,
                  content: nextContent,
                  filePaths: nextFilePaths,
                })
              : (patch.isPlaceholder ?? entry.isPlaceholder),
          }
        }),
      }
    }),
  }))

  return nextBook.groups.find((group) => group.id === groupId)?.tableEntries.find((entry) => entry.id === entryId) ?? null
}

export async function readPageMap(casePath: string): Promise<PageMap> {
  const pageMap = await readJsonFile<PageMap>(getPageMapFilePath(casePath), {})
  return normalizePageMap(pageMap)
}

export async function writePageMap(casePath: string, map: PageMap): Promise<void> {
  assertWorkflowAction("evidence_book", "prepare")
  await writeJsonFile(getPageMapFilePath(casePath), normalizePageMap(map))
}

export async function readPageCountMap(casePath: string): Promise<Record<string, number>> {
  const raw = await readJsonFile<Record<string, number>>(getPageCountFilePath(casePath), {})
  return normalizePageCountMap(raw)
}

export async function writePageCountMap(
  casePath: string,
  map: Record<string, number>,
): Promise<void> {
  assertWorkflowAction("evidence_book", "prepare")
  await writeJsonFile(getPageCountFilePath(casePath), normalizePageCountMap(map))
}

export async function readPageOrder(casePath: string): Promise<string[] | null> {
  const raw = await readJsonFile<string[] | null>(joinPath(casePath, PAGE_ORDER_FILE), null)
  if (!Array.isArray(raw) || raw.length === 0) {
    return null
  }

  const normalized = Array.from(
    new Set(
      raw
        .map((filePath) => (typeof filePath === "string" ? normalizeEvidenceFilePath(filePath) : ""))
        .filter(Boolean),
    ),
  )

  return normalized.length > 0 ? normalized : null
}

export async function writePageOrder(casePath: string, order: string[] | null): Promise<void> {
  assertWorkflowAction("evidence_book", "mutate")
  const normalized = order
    ? Array.from(new Set(order.map(normalizeEvidenceFilePath).filter(Boolean)))
    : null
  await writeJsonFile(joinPath(casePath, PAGE_ORDER_FILE), normalized && normalized.length > 0 ? normalized : null)
}

export async function addTableEntry(
  casePath: string,
  groupId: string,
  afterEntryId: string,
): Promise<EvidenceTableEntry> {
  const book = await readEvidenceBook(casePath)
  const group = book.groups.find((g) => g.id === groupId)
  if (!group) throw createAppError("FILE_IO", "证据组不存在。")

  const afterIndex = group.tableEntries.findIndex((e) => e.id === afterEntryId)
  const afterEntry = afterIndex >= 0 ? group.tableEntries[afterIndex] : group.tableEntries[group.tableEntries.length - 1]
  const allIds = book.groups.flatMap((g) => g.tableEntries.map((e) => e.id))
  const newId = nextId("et", allIds)

  const newEntry: EvidenceTableEntry = {
    id: newId,
    proofItemId: afterEntry?.proofItemId ?? group.proofItems[0]?.id ?? "",
    number: "",
    name: "",
    dates: [],
    content: "",
    filePaths: [],
    pageNumbers: undefined,
    source: undefined,
    isPlaceholder: false,
  }

  const nextEntries = [...group.tableEntries]
  if (afterIndex >= 0) {
    nextEntries.splice(afterIndex + 1, 0, newEntry)
  } else {
    nextEntries.push(newEntry)
  }

  const nextBook = await writeHydratedEvidenceBook(casePath, {
    ...book,
    groups: book.groups.map((g) =>
      g.id === groupId ? { ...g, tableEntries: nextEntries } : g,
    ),
  })

  return nextBook.groups.find((g) => g.id === groupId)?.tableEntries.find((e) => e.id === newId) ?? newEntry
}

export async function removeTableEntry(casePath: string, groupId: string, entryId: string): Promise<void> {
  await updateEvidenceBook(casePath, (book) => ({
    ...book,
    groups: book.groups.map((group) =>
      group.id !== groupId
        ? group
        : { ...group, tableEntries: group.tableEntries.filter((e) => e.id !== entryId) },
    ),
  }))
}

export async function applyPageMap(
  casePath: string,
  permit?: WorkflowRunPermit,
): Promise<void> {
  const [book, pageMap, pageCountMap] = await Promise.all([
    readEvidenceBook(casePath),
    readPageMap(casePath),
    readPageCountMap(casePath),
  ])

  await writeHydratedEvidenceBook(casePath, {
    ...book,
    groups: book.groups.map((group) => ({
      ...group,
      tableEntries: group.tableEntries.map((entry) => {
        const pageNumbers = deriveEntryPageNumbers(entry.filePaths, pageMap, pageCountMap)
        if (!pageNumbers) {
          return {
            ...entry,
            pageNumbers: undefined,
          }
        }

        return {
          ...entry,
          pageNumbers,
        }
      }),
    })),
  }, permit ? { permit } : { capability: "prepare" })
}

const SYNC_CHECK_EXTENSIONS = new Set(["pdf", "jpg", "jpeg", "png", "docx"])

function getSyncExtension(name: string) {
  const dot = name.lastIndexOf(".")
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ""
}

export interface EvidenceFileSyncStatus {
  stalePaths: string[]
  untrackedFiles: string[]
  totalFiles: number
}

function flattenEvidenceFileTree(nodes: FileNode[]): FileNode[] {
  const output: FileNode[] = []
  for (const node of nodes) {
    output.push(node)
    if (node.children?.length) {
      output.push(...flattenEvidenceFileTree(node.children))
    }
  }
  return output
}

export async function getEvidenceFileSyncStatus(
  casePath: string,
): Promise<EvidenceFileSyncStatus> {
  const [book, dirEntries] = await Promise.all([
    readEvidenceBook(casePath),
    listDirectory(joinPath(casePath, "evidence")).catch(
      () => [] as Awaited<ReturnType<typeof listDirectory>>,
    ),
  ])

  const trackedPaths = new Set(
    book.groups.flatMap((group) =>
      group.tableEntries.flatMap((entry) => entry.filePaths.map(normalizeEvidenceFilePath)),
    ),
  )
  const existingFiles = new Set<string>()
  for (const node of flattenEvidenceFileTree(dirEntries)) {
    if (node.is_dir) {
      continue
    }
    if (!SYNC_CHECK_EXTENSIONS.has(getSyncExtension(node.name))) {
      continue
    }
    const relPath = relativePath(casePath, node.path)
    if (!relPath) {
      continue
    }
    existingFiles.add(normalizeEvidenceFilePath(relPath))
  }

  return {
    stalePaths: [...trackedPaths]
      .filter((filePath) => !existingFiles.has(filePath))
      .sort((a, b) => a.localeCompare(b, "zh-CN")),
    untrackedFiles: [...existingFiles]
      .filter((filePath) => !trackedPaths.has(filePath))
      .sort((a, b) => a.localeCompare(b, "zh-CN")),
    totalFiles: existingFiles.size,
  }
}

export async function cleanupStaleEvidenceReferences(casePath: string): Promise<number> {
  const status = await getEvidenceFileSyncStatus(casePath)
  if (status.stalePaths.length === 0) {
    return 0
  }

  const stalePathSet = new Set(status.stalePaths.map(normalizeEvidenceFilePath))
  const [book, pageMap, pageCountMap] = await Promise.all([
    readEvidenceBook(casePath),
    readPageMap(casePath),
    readPageCountMap(casePath),
  ])

  const nextBook: EvidenceBook = {
    ...book,
    groups: book.groups.map((group) => {
      const nextEntries = group.tableEntries.map((entry) => {
        const nextFilePaths = entry.filePaths
          .map(normalizeEvidenceFilePath)
          .filter((filePath) => !stalePathSet.has(filePath))

        if (nextFilePaths.length === entry.filePaths.length) {
          return entry
        }

        return {
          ...entry,
          filePaths: nextFilePaths,
          isPlaceholder: deriveEntryPlaceholderState(entry, { filePaths: nextFilePaths }),
          pageNumbers: undefined,
        }
      })

      return {
        ...group,
        tableEntries: nextEntries,
        proofItems: group.proofItems.map((proofItem) => ({
          ...proofItem,
          status: deriveProofItemStatusFromEntries(
            nextEntries.filter((entry) => entry.proofItemId === proofItem.id),
          ),
        })),
      }
    }),
  }

  const nextPageMap = Object.fromEntries(
    Object.entries(pageMap).filter(([filePath]) => !stalePathSet.has(normalizeEvidenceFilePath(filePath))),
  )
  const nextPageCountMap = Object.fromEntries(
    Object.entries(pageCountMap).filter(([filePath]) => !stalePathSet.has(normalizeEvidenceFilePath(filePath))),
  )

  await Promise.all([
    writeEvidenceBook(casePath, nextBook),
    writePageMap(casePath, nextPageMap),
    writePageCountMap(casePath, nextPageCountMap),
  ])
  await applyPageMap(casePath)

  return status.stalePaths.length
}
