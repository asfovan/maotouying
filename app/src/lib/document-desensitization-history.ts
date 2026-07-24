import type {
  DocumentDesensitizationConfig,
  DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"
import { normalizeDocumentDesensitizationConfig } from "@/lib/document-desensitization-config"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath } from "@/lib/path-utils"

const DOCUMENT_DESENSITIZATION_INDEX_FILE = ".zhenguo/document-desensitization-index.json"

export interface DocumentDesensitizationHistoryRecord {
  id: string
  sourceFilePath: string
  sourceFileName: string
  outputFilePath?: string
  outputFileName?: string
  desensitizedAt: string
  replacementCount: number
  fieldCount: number
  customFieldCount: number
  durationMs?: number
  organizedSourcePath?: string
  organizedSourceReused?: boolean
  config: DocumentDesensitizationConfig
  result: DocumentDesensitizationResult
}

export interface DocumentDesensitizationIndex {
  records: DocumentDesensitizationHistoryRecord[]
}

function getIndexFilePath(casePath: string): string {
  return normalizePath(joinPath(casePath, DOCUMENT_DESENSITIZATION_INDEX_FILE))
}

function isValidRecord(value: unknown): value is DocumentDesensitizationHistoryRecord {
  const record = value as DocumentDesensitizationHistoryRecord | null

  return Boolean(
    record
    && typeof record.id === "string"
    && typeof record.sourceFilePath === "string"
    && typeof record.sourceFileName === "string"
    && typeof record.desensitizedAt === "string"
    && record.config != null
    && record.result != null,
  )
}

export async function readDocumentDesensitizationHistory(
  casePath: string,
): Promise<DocumentDesensitizationIndex> {
  const parsed = await readJsonFile<Partial<DocumentDesensitizationIndex> | null>(
    getIndexFilePath(casePath),
    null,
  )
  return {
    records: Array.isArray(parsed?.records)
      ? parsed.records.filter(isValidRecord)
      : [],
  }
}

export async function appendDocumentDesensitizationRecord(
  casePath: string,
  record: DocumentDesensitizationHistoryRecord,
): Promise<void> {
  const index = await readDocumentDesensitizationHistory(casePath)
  index.records.push(record)

  await writeJsonFile(getIndexFilePath(casePath), index)
}

export async function replaceDocumentDesensitizationRecord(
  casePath: string,
  id: string,
  record: DocumentDesensitizationHistoryRecord,
): Promise<void> {
  const index = await readDocumentDesensitizationHistory(casePath)
  const recordIndex = index.records.findIndex((item) => item.id === id)
  if (recordIndex < 0) {
    throw new Error("待覆盖的文档脱敏历史记录已不存在。")
  }

  index.records[recordIndex] = {
    ...record,
    id,
    config: normalizeDocumentDesensitizationConfig(record.config),
  }
  await writeJsonFile(getIndexFilePath(casePath), index)
}

export async function deleteDocumentDesensitizationRecord(
  casePath: string,
  id: string,
): Promise<void> {
  const index = await readDocumentDesensitizationHistory(casePath)

  await writeJsonFile(getIndexFilePath(casePath), {
    records: index.records.filter((record) => record.id !== id),
  })
}
