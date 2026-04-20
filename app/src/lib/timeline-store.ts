import type { DateConfidence, TimelineEvent } from "@/types/timeline"
import { nextId, readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath } from "@/lib/path-utils"

const TIMELINE_FILE = ".zhenguo/timeline.json"

export interface TimelineDraft {
  date?: string
  dateConfidence?: DateConfidence
  event: string
  parties?: string[]
  refs?: string[]
  notes?: string
  skillOrigin?: string
}

function getTimelineFilePath(casePath: string): string {
  return joinPath(casePath, TIMELINE_FILE)
}

function hydrateTimelineEvent(
  draft: TimelineDraft,
  existingIds: string[],
  existing?: TimelineEvent,
): TimelineEvent {
  const now = new Date().toISOString()

  return {
    id: existing?.id ?? nextId("t", existingIds),
    date: draft.date?.trim() ?? "",
    dateConfidence: draft.dateConfidence ?? existing?.dateConfidence ?? "unknown",
    event: draft.event.trim(),
    parties: draft.parties?.map((item) => item.trim()).filter(Boolean) ?? [],
    refs: draft.refs?.map((item) => normalizePath(item.trim())).filter(Boolean) ?? [],
    notes: draft.notes?.trim() || existing?.notes,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    skillOrigin: existing?.skillOrigin ?? draft.skillOrigin,
  }
}

export async function readTimeline(casePath: string): Promise<TimelineEvent[]> {
  return readJsonFile<TimelineEvent[]>(getTimelineFilePath(casePath), [])
}

export async function writeTimeline(casePath: string, events: TimelineEvent[]): Promise<void> {
  await writeJsonFile(getTimelineFilePath(casePath), events)
}

export async function addTimelineEvent(casePath: string, draft: TimelineDraft): Promise<TimelineEvent> {
  const events = await readTimeline(casePath)
  const next = hydrateTimelineEvent(draft, events.map((item) => item.id))
  await writeTimeline(casePath, [...events, next])
  return next
}

export async function addTimelineEvents(
  casePath: string,
  drafts: TimelineDraft[],
): Promise<TimelineEvent[]> {
  const events = await readTimeline(casePath)
  const nextItems = [...events]
  const saved: TimelineEvent[] = []

  for (const draft of drafts) {
    const next = hydrateTimelineEvent(draft, nextItems.map((item) => item.id))
    nextItems.push(next)
    saved.push(next)
  }

  await writeTimeline(casePath, nextItems)
  return saved
}

export async function updateTimelineEvent(
  casePath: string,
  id: string,
  patch: Partial<Omit<TimelineEvent, "id" | "createdAt">>,
): Promise<TimelineEvent | null> {
  const events = await readTimeline(casePath)
  const target = events.find((item) => item.id === id)
  if (!target) {
    return null
  }

  const updated: TimelineEvent = {
    ...target,
    ...patch,
    refs: patch.refs ? patch.refs.map((item) => normalizePath(item)) : target.refs,
    updatedAt: new Date().toISOString(),
  }

  await writeTimeline(
    casePath,
    events.map((item) => (item.id === id ? updated : item)),
  )

  return updated
}

export async function deleteTimelineEvent(casePath: string, id: string): Promise<void> {
  const events = await readTimeline(casePath)
  await writeTimeline(
    casePath,
    events.filter((item) => item.id !== id),
  )
}

export function exportTimelineMarkdown(events: TimelineEvent[]): string {
  const rows = events.map((item) =>
    `| ${item.date || "日期不明"} | ${item.event} | ${item.parties.join("、")} | ${item.refs.join("，")} |`,
  )

  return [
    "| 日期 | 事件 | 涉事当事人 | 关联材料 |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n")
}
