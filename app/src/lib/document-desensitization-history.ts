import { createDirectory, readFile, writeFile } from "@/commands/fs"
import type {
  DocumentDesensitizationConfig,
  DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"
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

function getIndexDirPath(casePath: string): string {
  return normalizePath(joinPath(casePath, ".zhenguo"))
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
  try {
    const raw = await readFile(getIndexFilePath(casePath))
    const parsed = JSON.parse(raw) as Partial<DocumentDesensitizationIndex> | null

    return {
      records: Array.isArray(parsed?.records)
        ? parsed.records.filter(isValidRecord)
        : [],
    }
  } catch {
    return { records: [] }
  }
}

export async function appendDocumentDesensitizationRecord(
  casePath: string,
  record: DocumentDesensitizationHistoryRecord,
): Promise<void> {
  const index = await readDocumentDesensitizationHistory(casePath)
  index.records.push(record)

  await createDirectory(getIndexDirPath(casePath))
  await writeFile(getIndexFilePath(casePath), JSON.stringify(index, null, 2))
}

export async function deleteDocumentDesensitizationRecord(
  casePath: string,
  id: string,
): Promise<void> {
  const index = await readDocumentDesensitizationHistory(casePath)

  await createDirectory(getIndexDirPath(casePath))
  await writeFile(
    getIndexFilePath(casePath),
    JSON.stringify(
      {
        records: index.records.filter((record) => record.id !== id),
      },
      null,
      2,
    ),
  )
}
