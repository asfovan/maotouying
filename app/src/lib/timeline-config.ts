import { getFileExtension } from "@/lib/path-utils"

export const TIMELINE_DIRECTORY = "timeline"
export const TIMELINE_EVENTS_RELATIVE_PATH = ".zhenguo/timeline-events.json"
export const TIMELINE_INDEX_RELATIVE_PATH = ".zhenguo/timeline-index.json"

export const TIMELINE_EXTRACTOR_VERSION = "maotouying-timeline-2026-08-02-long-document-1"

export const TIMELINE_SUPPORTED_EXTENSIONS = new Set([
  "pdf",
  "docx",
  "xlsx",
  "txt",
  "md",
  "jpg",
  "jpeg",
  "png",
])

export const getTimelineFileExtension = getFileExtension

export function isTimelineSupportedFile(filePath: string): boolean {
  return TIMELINE_SUPPORTED_EXTENSIONS.has(getTimelineFileExtension(filePath))
}

export function isTimelineEventsRelativePath(relativePath: string): boolean {
  return relativePath.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()
    === TIMELINE_EVENTS_RELATIVE_PATH
}
