import { createDirectory, readFile, writeFile } from "@/commands/fs"
import { joinPath, normalizePath } from "@/lib/path-utils"
import type { TimelineData, TimelineEvent } from "@/types/timeline"

const TIMELINE_EVENTS_FILE = ".zhenguo/timeline-events.json"

function getDir(casePath: string) {
  return normalizePath(joinPath(casePath, ".zhenguo"))
}

function getFilePath(casePath: string) {
  return normalizePath(joinPath(casePath, TIMELINE_EVENTS_FILE))
}

async function ensureDir(casePath: string) {
  await createDirectory(getDir(casePath))
}

function isValidEvent(value: unknown): value is TimelineEvent {
  const event = value as TimelineEvent | null
  return Boolean(event && typeof event.id === "string" && typeof event.event === "string")
}

export async function readTimelineEvents(casePath: string): Promise<TimelineEvent[]> {
  try {
    const raw = await readFile(getFilePath(casePath))
    const parsed = JSON.parse(raw) as Partial<TimelineData> | null
    return Array.isArray(parsed?.events) ? parsed.events.filter(isValidEvent) : []
  } catch {
    return []
  }
}

export async function writeTimelineEvents(casePath: string, events: TimelineEvent[]): Promise<void> {
  await ensureDir(casePath)
  const data: TimelineData = { events, updatedAt: new Date().toISOString() }
  await writeFile(getFilePath(casePath), JSON.stringify(data, null, 2))
}

export async function mergeGeneratedTimelineEvents(
  casePath: string,
  rawEvents: Array<{ date: string; event: string; source: string }>,
): Promise<void> {
  if (rawEvents.length === 0) {
    return
  }

  const existing = await readTimelineEvents(casePath)
  const dedupMap = new Map(existing.map((event) => [`${event.date}::${event.event}`, event]))
  const now = new Date().toISOString()

  for (const raw of rawEvents) {
    const key = `${raw.date}::${raw.event}`
    if (!dedupMap.has(key)) {
      const confidence =
        raw.date === "unknown"
          ? "unknown"
          : /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
            ? "exact"
            : "approx"

      dedupMap.set(key, {
        id: crypto.randomUUID(),
        date: raw.date,
        dateConfidence: confidence,
        event: raw.event,
        parties: [],
        refs: [raw.source],
        createdAt: now,
        updatedAt: now,
        skillOrigin: "timeline-generator",
      })
    }
  }

  const merged = [...dedupMap.values()].sort((left, right) => left.date.localeCompare(right.date))
  await writeTimelineEvents(casePath, merged)
}
