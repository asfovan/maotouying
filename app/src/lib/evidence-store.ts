import type { Evidence, EvidenceType } from "@/types/evidence"
import { EVIDENCE_TYPES } from "@/types/evidence"
import { nextId, readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath } from "@/lib/path-utils"

const EVIDENCE_FILE = ".zhenguo/evidence.json"

export interface EvidenceDraft {
  name: string
  type?: EvidenceType
  path: string
  proves?: string
  source?: string
  skillOrigin?: string
  notes?: string
}

function getEvidenceFilePath(casePath: string): string {
  return joinPath(casePath, EVIDENCE_FILE)
}

function normalizeEvidenceType(type?: string): EvidenceType {
  return EVIDENCE_TYPES.includes((type ?? "") as EvidenceType) ? (type as EvidenceType) : "其他"
}

function hydrateEvidence(draft: EvidenceDraft, existingIds: string[], existing?: Evidence): Evidence {
  const now = new Date().toISOString()

  return {
    id: existing?.id ?? nextId("e", existingIds),
    name: draft.name.trim(),
    type: normalizeEvidenceType(draft.type),
    path: normalizePath(draft.path.trim().replace(/^\.\//, "")),
    proves: draft.proves?.trim() ?? "",
    source: draft.source?.trim() ?? "",
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    skillOrigin: existing?.skillOrigin ?? draft.skillOrigin,
    notes: draft.notes?.trim() || existing?.notes,
  }
}

export async function readEvidence(casePath: string): Promise<Evidence[]> {
  return readJsonFile<Evidence[]>(getEvidenceFilePath(casePath), [])
}

export async function writeEvidence(casePath: string, evidences: Evidence[]): Promise<void> {
  await writeJsonFile(getEvidenceFilePath(casePath), evidences)
}

export async function addEvidence(casePath: string, draft: EvidenceDraft): Promise<Evidence> {
  const evidences = await readEvidence(casePath)
  const next = hydrateEvidence(draft, evidences.map((item) => item.id))
  await writeEvidence(casePath, [...evidences, next])
  return next
}

export async function upsertEvidenceBatch(
  casePath: string,
  drafts: EvidenceDraft[],
): Promise<{ saved: Evidence[]; overwritten: string[] }> {
  const evidences = await readEvidence(casePath)
  const nextItems = [...evidences]
  const overwritten: string[] = []
  const saved: Evidence[] = []

  for (const draft of drafts) {
    const existingIndex = nextItems.findIndex((item) => item.path === normalizePath(draft.path))
    if (existingIndex >= 0) {
      const existing = nextItems[existingIndex]
      const merged = hydrateEvidence(draft, nextItems.map((item) => item.id), existing)
      nextItems[existingIndex] = merged
      overwritten.push(existing.id)
      saved.push(merged)
      continue
    }

    const created = hydrateEvidence(draft, nextItems.map((item) => item.id))
    nextItems.push(created)
    saved.push(created)
  }

  await writeEvidence(casePath, nextItems)
  return { saved, overwritten }
}

export async function updateEvidence(
  casePath: string,
  id: string,
  patch: Partial<Omit<Evidence, "id" | "createdAt">>,
): Promise<Evidence | null> {
  const evidences = await readEvidence(casePath)
  const target = evidences.find((item) => item.id === id)
  if (!target) {
    return null
  }

  const updated: Evidence = {
    ...target,
    ...patch,
    path: patch.path ? normalizePath(patch.path) : target.path,
    updatedAt: new Date().toISOString(),
  }

  await writeEvidence(
    casePath,
    evidences.map((item) => (item.id === id ? updated : item)),
  )

  return updated
}

export async function deleteEvidence(casePath: string, id: string): Promise<void> {
  const evidences = await readEvidence(casePath)
  await writeEvidence(
    casePath,
    evidences.filter((item) => item.id !== id),
  )
}

export function exportEvidenceMarkdown(evidences: Evidence[]): string {
  const rows = evidences.map((item, index) =>
    `| ${index + 1} | ${item.name} | ${item.type} | ${item.path} | ${item.proves} | ${item.source} |`,
  )

  return [
    "| 序号 | 证据名称 | 证据类型 | 文件路径 | 证明内容 | 来源/出处 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n")
}
