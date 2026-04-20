import { createDirectory, readFile, writeFile } from "@/commands/fs"
import { joinPath, normalizePath } from "@/lib/path-utils"

const TIMELINE_FILE = ".zhenguo/timeline.md"

export function normalizeTimelineMarkdown(markdown: string): string {
  return markdown.replace(/^(\s*)[-*+] /gm, "$1- ")
}

function getTimelineDirPath(casePath: string): string {
  return normalizePath(joinPath(casePath, ".zhenguo"))
}

function getTimelineFilePath(casePath: string): string {
  return normalizePath(joinPath(casePath, TIMELINE_FILE))
}

async function ensureTimelineDir(casePath: string): Promise<void> {
  await createDirectory(getTimelineDirPath(casePath))
}

export async function readTimeline(casePath: string): Promise<string> {
  try {
    return await readFile(getTimelineFilePath(casePath))
  } catch {
    return ""
  }
}

export async function writeTimeline(casePath: string, markdown: string): Promise<void> {
  await ensureTimelineDir(casePath)
  await writeFile(getTimelineFilePath(casePath), normalizeTimelineMarkdown(markdown))
}

export async function appendToTimeline(casePath: string, content: string): Promise<void> {
  const trimmedContent = content.trim()
  if (!trimmedContent) {
    return
  }

  const existing = (await readTimeline(casePath)).trim()
  const nextMarkdown = existing ? `${existing}\n\n${trimmedContent}` : trimmedContent
  await writeTimeline(casePath, nextMarkdown)
}
