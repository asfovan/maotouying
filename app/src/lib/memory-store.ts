import { joinPath } from "@/lib/path-utils"
import { nextId, readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import type { MemoryItem, WorkspaceMemory } from "@/types/memory"

const MEMORY_FILE = ".zhenguo/memory.json"

function getMemoryFilePath(casePath: string): string {
  return joinPath(casePath, MEMORY_FILE)
}

function emptyMemory(): WorkspaceMemory {
  return { items: [] }
}

function formatMemoryKind(kind: MemoryItem["kind"]): string {
  switch (kind) {
    case "summary":
      return "摘要"
    case "decision":
      return "决策"
    case "followup":
      return "待跟进"
    case "note":
      return "备注"
    default:
      return kind
  }
}

export async function readMemory(casePath: string): Promise<WorkspaceMemory> {
  return readJsonFile<WorkspaceMemory>(getMemoryFilePath(casePath), emptyMemory())
}

export async function writeMemory(casePath: string, memory: WorkspaceMemory): Promise<void> {
  await writeJsonFile(getMemoryFilePath(casePath), memory)
}

export async function addMemoryItem(
  casePath: string,
  draft: Omit<MemoryItem, "id" | "createdAt" | "updatedAt">,
): Promise<MemoryItem> {
  const memory = await readMemory(casePath)
  const now = new Date().toISOString()
  const nextItem: MemoryItem = {
    ...draft,
    id: nextId("m", memory.items.map((item) => item.id)),
    createdAt: now,
    updatedAt: now,
  }

  await writeMemory(casePath, {
    items: [...memory.items, nextItem],
  })

  return nextItem
}

export async function updateMemoryItem(
  casePath: string,
  id: string,
  patch: Partial<Omit<MemoryItem, "id" | "createdAt">>,
): Promise<MemoryItem | null> {
  const memory = await readMemory(casePath)
  const target = memory.items.find((item) => item.id === id)
  if (!target) {
    return null
  }

  const updated: MemoryItem = {
    ...target,
    ...patch,
    updatedAt: new Date().toISOString(),
  }

  await writeMemory(casePath, {
    items: memory.items.map((item) => (item.id === id ? updated : item)),
  })

  return updated
}

export async function deleteMemoryItem(casePath: string, id: string): Promise<void> {
  const memory = await readMemory(casePath)
  await writeMemory(casePath, {
    items: memory.items.filter((item) => item.id !== id),
  })
}

export async function getMemoryForPrompt(casePath: string): Promise<string> {
  const memory = await readMemory(casePath)
  if (!memory.items.length) {
    return ""
  }

  return [
    "[案件记忆]",
    ...memory.items.map((item) => `- [${formatMemoryKind(item.kind)}] ${item.content}`),
  ].join("\n")
}
