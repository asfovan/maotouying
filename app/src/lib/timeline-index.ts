import type { FileFingerprint } from "@/commands/fs"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath } from "@/lib/path-utils"
import { TIMELINE_INDEX_RELATIVE_PATH } from "@/lib/timeline-config"

export type TimelineFileRecordStatus = "success" | "failed"

export interface TimelineFileRecord {
  relativePath: string
  processedAt: string
  eventsExtracted: number
  sourceFingerprint: FileFingerprint | null
  extractorVersion: string
  status?: TimelineFileRecordStatus
  attemptedAt?: string
  error?: string
}

export interface TimelineIndex {
  processedFiles: TimelineFileRecord[]
}

function getTimelineIndexPath(casePath: string) {
  return normalizePath(joinPath(casePath, TIMELINE_INDEX_RELATIVE_PATH))
}

function isTimelineFileRecord(value: unknown): value is TimelineFileRecord {
  const record = value as TimelineFileRecord | null
  return Boolean(
    record
    && typeof record.relativePath === "string"
    && typeof record.processedAt === "string"
    && typeof record.eventsExtracted === "number"
    && typeof record.extractorVersion === "string"
    && (record.sourceFingerprint === null || typeof record.sourceFingerprint === "object")
    && (record.status === undefined || record.status === "success" || record.status === "failed")
  )
}

export async function readTimelineIndex(casePath: string): Promise<TimelineIndex> {
  const parsed = await readJsonFile<Partial<TimelineIndex> | null>(
    getTimelineIndexPath(casePath),
    null,
  )
  return {
    processedFiles: Array.isArray(parsed?.processedFiles)
      ? parsed.processedFiles.filter(isTimelineFileRecord)
      : [],
  }
}

export async function upsertTimelineRecord(casePath: string, record: TimelineFileRecord): Promise<void> {
  const index = await readTimelineIndex(casePath)
  const existingIndex = index.processedFiles.findIndex((item) => item.relativePath === record.relativePath)

  if (existingIndex >= 0) {
    index.processedFiles[existingIndex] = record
  } else {
    index.processedFiles.push(record)
  }

  await writeJsonFile(getTimelineIndexPath(casePath), index)
}

export async function removeTimelineRecord(casePath: string, relativePath: string): Promise<void> {
  const index = await readTimelineIndex(casePath)
  const next = index.processedFiles.filter((item) => item.relativePath !== relativePath)
  if (next.length === index.processedFiles.length) {
    return
  }
  await writeJsonFile(getTimelineIndexPath(casePath), { processedFiles: next })
}

export async function clearTimelineIndex(casePath: string): Promise<void> {
  await writeJsonFile(getTimelineIndexPath(casePath), { processedFiles: [] })
}

export function timelineFingerprintsEqual(
  left: FileFingerprint | null | undefined,
  right: FileFingerprint | null | undefined,
): boolean {
  return Boolean(
    left
    && right
    && left.sizeBytes === right.sizeBytes
    && left.modifiedNs === right.modifiedNs
    && left.sha256 === right.sha256,
  )
}

export function isTimelineRecordCurrent(
  record: TimelineFileRecord | undefined,
  fingerprint: FileFingerprint,
  extractorVersion: string,
): boolean {
  return Boolean(
    record
    && record.status !== "failed"
    && record.extractorVersion === extractorVersion
    && timelineFingerprintsEqual(record.sourceFingerprint, fingerprint),
  )
}
