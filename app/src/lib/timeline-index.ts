import { createDirectory, readFile, writeFile } from "@/commands/fs"
import { joinPath, normalizePath } from "@/lib/path-utils"

const TIMELINE_INDEX_FILE = ".zhenguo/timeline-index.json"

export interface TimelineFileRecord {
  relativePath: string
  processedAt: string
  eventsExtracted: number
}

export interface TimelineIndex {
  processedFiles: TimelineFileRecord[]
}

function getTimelineIndexDirPath(casePath: string) {
  return normalizePath(joinPath(casePath, ".zhenguo"))
}

function getTimelineIndexPath(casePath: string) {
  return normalizePath(joinPath(casePath, TIMELINE_INDEX_FILE))
}

async function ensureTimelineIndexDir(casePath: string): Promise<void> {
  await createDirectory(getTimelineIndexDirPath(casePath))
}

function isTimelineFileRecord(value: unknown): value is TimelineFileRecord {
  const record = value as TimelineFileRecord | null
  return Boolean(
    record
    && typeof record.relativePath === "string"
    && typeof record.processedAt === "string"
    && typeof record.eventsExtracted === "number",
  )
}

export async function readTimelineIndex(casePath: string): Promise<TimelineIndex> {
  try {
    const raw = await readFile(getTimelineIndexPath(casePath))
    const parsed = JSON.parse(raw) as Partial<TimelineIndex> | null

    return {
      processedFiles: Array.isArray(parsed?.processedFiles)
        ? parsed.processedFiles.filter(isTimelineFileRecord)
        : [],
    }
  } catch {
    return { processedFiles: [] }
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

  await ensureTimelineIndexDir(casePath)
  await writeFile(getTimelineIndexPath(casePath), JSON.stringify(index, null, 2))
}
