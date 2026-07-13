import {
  type ContractPerspective,
  type ContractReviewConfig,
  type ContractReviewResult,
  type ContractType,
} from "@/lib/contract-review-prompts"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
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
  const parsed = await readJsonFile<Partial<ContractReviewIndex> | null>(
    getIndexFilePath(casePath),
    null,
  )
  return {
    records: Array.isArray(parsed?.records)
      ? parsed.records.filter(isValidRecord)
      : [],
  }
}

export async function appendContractReviewRecord(
  casePath: string,
  record: ContractReviewHistoryRecord,
): Promise<void> {
  const index = await readContractReviewHistory(casePath)
  index.records.push(record)

  await writeJsonFile(getIndexFilePath(casePath), index)
}

export async function deleteContractReviewRecord(casePath: string, id: string): Promise<void> {
  const index = await readContractReviewHistory(casePath)

  await writeJsonFile(getIndexFilePath(casePath), {
    records: index.records.filter((record) => record.id !== id),
  })
}
