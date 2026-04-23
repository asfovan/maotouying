import { nextId, readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath } from "@/lib/path-utils"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry, PageMap, ProofItem } from "@/types/evidence"

const EVIDENCE_BOOK_FILE = ".zhenguo/evidence-book.json"
const PAGE_MAP_FILE = ".zhenguo/page-map.json"

function now() {
  return new Date().toISOString()
}

function getEvidenceBookFilePath(casePath: string) {
  return joinPath(casePath, EVIDENCE_BOOK_FILE)
}

function getPageMapFilePath(casePath: string) {
  return joinPath(casePath, PAGE_MAP_FILE)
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

function normalizePageNumbers(value: string | undefined) {
  const normalized = value?.trim()
  return normalized ? normalized : undefined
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
        pageNumbers: normalizePageNumbers(entry.pageNumbers),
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
  return {
    petitioner: trimText(book?.petitioner) || undefined,
    caseNumber: trimText(book?.caseNumber) || undefined,
    submissionDate: trimText(book?.submissionDate) || undefined,
    groups: hydrateGroups(book?.groups),
    updatedAt: trimText(book?.updatedAt) || now(),
  }
}

function normalizePageMap(map: PageMap | undefined) {
  return Object.fromEntries(
    Object.entries(map ?? {})
      .map(([filePath, pageNumber]) => [normalizeEvidenceFilePath(filePath), Number(pageNumber)] as const)
      .filter(([filePath, pageNumber]) => Boolean(filePath) && Number.isFinite(pageNumber) && pageNumber > 0),
  )
}

async function writeHydratedEvidenceBook(casePath: string, book: EvidenceBook) {
  const nextBook = hydrateEvidenceBook({
    ...book,
    updatedAt: now(),
  })
  await writeJsonFile(getEvidenceBookFilePath(casePath), nextBook)
  return nextBook
}

async function updateEvidenceBook(casePath: string, updater: (book: EvidenceBook) => EvidenceBook) {
  const currentBook = await readEvidenceBook(casePath)
  return writeHydratedEvidenceBook(casePath, updater(currentBook))
}

function deriveEntryPageNumbers(filePaths: string[], pageMap: PageMap) {
  const pageNumbers = Array.from(
    new Set(
      filePaths
        .map((filePath) => pageMap[normalizeEvidenceFilePath(filePath)])
        .filter((value): value is number => Number.isFinite(value)),
    ),
  ).sort((a, b) => a - b)

  if (pageNumbers.length === 0) {
    return undefined
  }

  if (pageNumbers.length === 1) {
    return String(pageNumbers[0])
  }

  const isContinuous = pageNumbers.every((value, index) => index === 0 || value === pageNumbers[index - 1] + 1)
  return isContinuous ? `${pageNumbers[0]}-${pageNumbers[pageNumbers.length - 1]}` : pageNumbers.join("、")
}

export async function readEvidenceBook(casePath: string): Promise<EvidenceBook> {
  const book = await readJsonFile<EvidenceBook>(getEvidenceBookFilePath(casePath), createEmptyEvidenceBook())
  return hydrateEvidenceBook(book)
}

export async function writeEvidenceBook(casePath: string, book: EvidenceBook): Promise<void> {
  await writeHydratedEvidenceBook(casePath, book)
}

export async function updateEvidenceBookMeta(
  casePath: string,
  patch: Pick<EvidenceBook, "petitioner" | "caseNumber" | "submissionDate">,
): Promise<EvidenceBook> {
  return updateEvidenceBook(casePath, (book) => ({
    ...book,
    petitioner: trimText(patch.petitioner) || undefined,
    caseNumber: trimText(patch.caseNumber) || undefined,
    submissionDate: trimText(patch.submissionDate) || undefined,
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
    throw new Error("保存证据组失败")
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
    throw new Error("保存证明条目失败")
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
        tableEntries: group.tableEntries.map((entry) =>
          entry.id === entryId
            ? {
                ...entry,
                number: patch.number !== undefined ? (trimText(patch.number) || entry.number) : entry.number,
                name: patch.name !== undefined ? trimText(patch.name) : entry.name,
                dates: patch.dates ? normalizeDates(patch.dates) : entry.dates,
                content: patch.content !== undefined ? trimText(patch.content) : entry.content,
                filePaths: patch.filePaths
                  ? patch.filePaths.map(normalizeEvidenceFilePath).filter(Boolean)
                  : entry.filePaths,
                pageNumbers: patch.pageNumbers !== undefined ? normalizePageNumbers(patch.pageNumbers) : entry.pageNumbers,
                source: 'source' in patch ? patch.source : entry.source,
                isPlaceholder: patch.isPlaceholder ?? entry.isPlaceholder,
              }
            : entry,
        ),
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
  await writeJsonFile(getPageMapFilePath(casePath), normalizePageMap(map))
}

export async function addTableEntry(
  casePath: string,
  groupId: string,
  afterEntryId: string,
): Promise<EvidenceTableEntry> {
  const book = await readEvidenceBook(casePath)
  const group = book.groups.find((g) => g.id === groupId)
  if (!group) throw new Error("证据组不存在")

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

export async function applyPageMap(casePath: string): Promise<void> {
  const [book, pageMap] = await Promise.all([readEvidenceBook(casePath), readPageMap(casePath)])

  await writeHydratedEvidenceBook(casePath, {
    ...book,
    groups: book.groups.map((group) => ({
      ...group,
      tableEntries: group.tableEntries.map((entry) => {
        const pageNumbers = deriveEntryPageNumbers(entry.filePaths, pageMap)
        if (!pageNumbers) {
          return entry.filePaths.length > 0
            ? {
                ...entry,
                pageNumbers: undefined,
              }
            : entry
        }

        return {
          ...entry,
          pageNumbers,
        }
      }),
    })),
  })
}
