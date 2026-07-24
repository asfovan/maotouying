import { createDirectory } from "@/commands/fs"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { joinPath, normalizePath } from "@/lib/path-utils"
import { TIMELINE_EVENTS_RELATIVE_PATH } from "@/lib/timeline-config"
import { assertTimelineWriteAccess } from "@/lib/timeline-write-access"
import type { WorkflowRunPermit } from "@/lib/workflow-authorization"
import type {
  TimelineData,
  TimelineEvent,
  TimelineGeneratedSource,
} from "@/types/timeline"

export const TIMELINE_GENERATOR_ORIGIN = "timeline-generator"

interface RawGeneratedTimelineEvent {
  date: string
  event: string
  source: string
  sourceLocation?: string
  excerpt?: string
}

function getDir(casePath: string) {
  return normalizePath(joinPath(casePath, ".zhenguo"))
}

function getFilePath(casePath: string) {
  return normalizePath(joinPath(casePath, TIMELINE_EVENTS_RELATIVE_PATH))
}

async function ensureDir(casePath: string) {
  await createDirectory(getDir(casePath))
}

function normalizeReference(value: string): string {
  return normalizePath(value).replace(/^\/+/, "")
}

function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values.map(normalizeReference).filter(Boolean)))
}

function normalizeGeneratedSources(value: unknown): TimelineGeneratedSource[] {
  if (!Array.isArray(value)) {
    return []
  }

  const sources = value.flatMap((item): TimelineGeneratedSource[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return []
    }
    const candidate = item as Record<string, unknown>
    if (typeof candidate.path !== "string" || !candidate.path.trim()) {
      return []
    }
    return [{
      path: normalizeReference(candidate.path),
      ...(typeof candidate.sourceLocation === "string" && candidate.sourceLocation.trim()
        ? { sourceLocation: candidate.sourceLocation.trim() }
        : {}),
      ...(typeof candidate.excerpt === "string" && candidate.excerpt.trim()
        ? { excerpt: candidate.excerpt.trim() }
        : {}),
    }]
  })

  const deduped = new Map<string, TimelineGeneratedSource>()
  for (const source of sources) {
    const key = `${source.path}::${source.sourceLocation ?? ""}::${source.excerpt ?? ""}`
    deduped.set(key, source)
  }
  return [...deduped.values()]
}

function normalizeTimelineEvent(event: TimelineEvent): TimelineEvent {
  const hasGeneratedSourcesField = Array.isArray(event.generatedSources)
  const generatedSources = normalizeGeneratedSources(event.generatedSources)
  const legacyGeneratedSources = !hasGeneratedSourcesField && event.skillOrigin === TIMELINE_GENERATOR_ORIGIN
    ? uniqueStrings(event.refs).map((path) => ({ path }))
    : generatedSources
  const generatedPaths = new Set(legacyGeneratedSources.map((source) => source.path))
  const manualRefs = uniqueStrings(
    event.manualRefs
      ?? (event.skillOrigin === TIMELINE_GENERATOR_ORIGIN
        ? event.refs.filter((reference) => !generatedPaths.has(normalizeReference(reference)))
        : event.refs),
  )
  const refs = uniqueStrings([
    ...manualRefs,
    ...legacyGeneratedSources.map((source) => source.path),
  ])

  return {
    ...event,
    refs,
    manualRefs,
    generatedSources: legacyGeneratedSources,
  }
}

function isValidEvent(value: unknown): value is TimelineEvent {
  const event = value as TimelineEvent | null
  return Boolean(
    event
    && typeof event.id === "string"
    && typeof event.event === "string"
    && typeof event.date === "string"
    && Array.isArray(event.refs)
    && Array.isArray(event.parties),
  )
}

function eventKey(event: Pick<TimelineEvent, "date" | "event">): string {
  return `${event.date}::${event.event.trim()}`
}

function confidenceForDate(date: string): TimelineEvent["dateConfidence"] {
  if (date === "unknown") return "unknown"
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? "exact" : "approx"
}

function sourceFromRaw(raw: RawGeneratedTimelineEvent): TimelineGeneratedSource {
  return {
    path: normalizeReference(raw.source),
    ...(raw.sourceLocation ? { sourceLocation: raw.sourceLocation } : {}),
    ...(raw.excerpt ? { excerpt: raw.excerpt } : {}),
  }
}

function removeGeneratedSourceFromEvents(
  events: TimelineEvent[],
  sourcePath: string,
): TimelineEvent[] {
  const normalizedSource = normalizeReference(sourcePath)
  const now = new Date().toISOString()

  return events.flatMap((rawEvent): TimelineEvent[] => {
    const event = normalizeTimelineEvent(rawEvent)
    const generatedSources = event.generatedSources?.filter(
      (source) => normalizeReference(source.path) !== normalizedSource,
    ) ?? []
    const removed = generatedSources.length !== (event.generatedSources?.length ?? 0)
    if (!removed) {
      return [event]
    }

    const manualRefs = event.manualRefs ?? []
    if (
      event.skillOrigin === TIMELINE_GENERATOR_ORIGIN
      && generatedSources.length === 0
      && manualRefs.length === 0
    ) {
      return []
    }

    return [{
      ...event,
      generatedSources,
      refs: uniqueStrings([...manualRefs, ...generatedSources.map((source) => source.path)]),
      updatedAt: now,
    }]
  })
}

export async function readTimelineEvents(casePath: string): Promise<TimelineEvent[]> {
  const parsed = await readJsonFile<Partial<TimelineData> | null>(getFilePath(casePath), null)
  return Array.isArray(parsed?.events)
    ? parsed.events.filter(isValidEvent).map(normalizeTimelineEvent)
    : []
}

export async function writeTimelineEvents(
  casePath: string,
  events: TimelineEvent[],
  permit?: WorkflowRunPermit,
): Promise<void> {
  assertTimelineWriteAccess(permit)
  await ensureDir(casePath)
  const normalizedEvents = events.map(normalizeTimelineEvent)
  const data: TimelineData = {
    events: normalizedEvents,
    updatedAt: new Date().toISOString(),
  }
  await writeJsonFile(getFilePath(casePath), data)
}

export async function replaceGeneratedTimelineEventsForSource(
  casePath: string,
  sourcePath: string,
  rawEvents: RawGeneratedTimelineEvent[],
  permit?: WorkflowRunPermit,
): Promise<void> {
  assertTimelineWriteAccess(permit)
  const normalizedSource = normalizeReference(sourcePath)
  const existing = removeGeneratedSourceFromEvents(await readTimelineEvents(casePath), normalizedSource)
  const byKey = new Map(existing.map((event) => [eventKey(event), event]))
  const now = new Date().toISOString()

  for (const raw of rawEvents) {
    const source = sourceFromRaw({ ...raw, source: normalizedSource })
    const key = eventKey(raw)
    const current = byKey.get(key)
    if (current) {
      const generatedSources = normalizeGeneratedSources([
        ...(current.generatedSources ?? []),
        source,
      ])
      byKey.set(key, {
        ...current,
        generatedSources,
        refs: uniqueStrings([
          ...(current.manualRefs ?? []),
          ...generatedSources.map((item) => item.path),
        ]),
        updatedAt: now,
      })
      continue
    }

    byKey.set(key, {
      id: crypto.randomUUID(),
      date: raw.date,
      dateConfidence: confidenceForDate(raw.date),
      event: raw.event,
      parties: [],
      refs: [normalizedSource],
      manualRefs: [],
      generatedSources: [source],
      createdAt: now,
      updatedAt: now,
      skillOrigin: TIMELINE_GENERATOR_ORIGIN,
    })
  }

  const next = [...byKey.values()].sort((left, right) => left.date.localeCompare(right.date))
  await writeTimelineEvents(casePath, next, permit)
}

export async function removeGeneratedTimelineSource(
  casePath: string,
  sourcePath: string,
  permit?: WorkflowRunPermit,
): Promise<void> {
  assertTimelineWriteAccess(permit)
  const existing = await readTimelineEvents(casePath)
  const next = removeGeneratedSourceFromEvents(existing, sourcePath)
  if (JSON.stringify(next) === JSON.stringify(existing)) {
    return
  }
  await writeTimelineEvents(casePath, next, permit)
}

export async function clearTimelineEvents(
  casePath: string,
  permit?: WorkflowRunPermit,
): Promise<void> {
  await writeTimelineEvents(casePath, [], permit)
}

/** @deprecated Use replaceGeneratedTimelineEventsForSource for source-safe updates. */
export async function mergeGeneratedTimelineEvents(
  casePath: string,
  rawEvents: RawGeneratedTimelineEvent[],
  permit?: WorkflowRunPermit,
): Promise<void> {
  const grouped = new Map<string, RawGeneratedTimelineEvent[]>()
  for (const event of rawEvents) {
    const source = normalizeReference(event.source)
    grouped.set(source, [...(grouped.get(source) ?? []), event])
  }
  for (const [source, events] of grouped) {
    await replaceGeneratedTimelineEventsForSource(casePath, source, events, permit)
  }
}
