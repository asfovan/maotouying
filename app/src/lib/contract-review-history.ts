import { createDirectory, readFile, writeFile } from "@/commands/fs"
import {
  type ContractPerspective,
  type ContractReviewConfig,
  type ContractReviewResult,
  type ContractType,
} from "@/lib/contract-review-prompts"
import { joinPath, normalizePath } from "@/lib/path-utils"

const CONTRACT_REVIEW_INDEX_FILE = ".zhenguo/contract-review-index.json"

export interface ContractReviewHistoryRecord {
  id: string
  contractFilePath: string
  contractFileName: string
  contractType: ContractType
  perspective: ContractPerspective
  reviewedAt: string
  overallAssessment: "high_risk" | "medium_risk" | "low_risk"
  riskCount: number
  config: ContractReviewConfig
  result: ContractReviewResult
}

export interface ContractReviewIndex {
  records: ContractReviewHistoryRecord[]
}

function getIndexDirPath(casePath: string): string {
  return normalizePath(joinPath(casePath, ".zhenguo"))
}

function getIndexFilePath(casePath: string): string {
  return normalizePath(joinPath(casePath, CONTRACT_REVIEW_INDEX_FILE))
}

function isValidRecord(value: unknown): value is ContractReviewHistoryRecord {
  const record = value as ContractReviewHistoryRecord | null

  return Boolean(
    record
    && typeof record.id === "string"
    && typeof record.contractFilePath === "string"
    && typeof record.contractFileName === "string"
    && typeof record.reviewedAt === "string"
    && record.result != null,
  )
}

export async function readContractReviewHistory(casePath: string): Promise<ContractReviewIndex> {
  try {
    const raw = await readFile(getIndexFilePath(casePath))
    const parsed = JSON.parse(raw) as Partial<ContractReviewIndex> | null

    return {
      records: Array.isArray(parsed?.records)
        ? parsed.records.filter(isValidRecord)
        : [],
    }
  } catch {
    return { records: [] }
  }
}

export async function appendContractReviewRecord(
  casePath: string,
  record: ContractReviewHistoryRecord,
): Promise<void> {
  const index = await readContractReviewHistory(casePath)
  index.records.push(record)

  await createDirectory(getIndexDirPath(casePath))
  await writeFile(getIndexFilePath(casePath), JSON.stringify(index, null, 2))
}

export async function deleteContractReviewRecord(casePath: string, id: string): Promise<void> {
  const index = await readContractReviewHistory(casePath)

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
