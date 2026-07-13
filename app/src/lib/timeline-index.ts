import type { FileFingerprint } from "@/commands/fs"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath } from "@/lib/path-utils"

const TIMELINE_INDEX_FILE = ".zhenguo/timeline-index.json"

export interface TimelineFileRecord {
  relativePath: string
  processedAt: string
  eventsExtracted: number
  sourceFingerprint: FileFingerprint
  extractorVersion: string
}

export interface TimelineIndex {
  processedFiles: TimelineFileRecord[]
}

function getTimelineIndexPath(casePath: string) {
  return normalizePath(joinPath(casePath, TIMELINE_INDEX_FILE))
}

function isTimelineFileRecord(value: unknown): value is TimelineFileRecord {
  const record = value as TimelineFileRecord | null
  return Boolean(
    record
    && typeof record.relativePath === "string"
    && typeof record.processedAt === "string"
    && typeof record.eventsExtracted === "number"
    && typeof record.extractorVersion === "string"
    && record.sourceFingerprint != null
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
