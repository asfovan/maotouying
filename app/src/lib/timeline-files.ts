import {
  copyFile,
  createDirectory,
  deleteFile,
  fileExists,
  getFileFingerprint,
  listDirectory,
} from "@/commands/fs"
import { createAppError } from "@/lib/app-error"
import {
  getTimelineFileExtension,
  isTimelineSupportedFile,
  TIMELINE_DIRECTORY,
} from "@/lib/timeline-config"
import {
  type TimelineFileRecord,
} from "@/lib/timeline-index"
import {
  basename,
  getFileStem,
  joinPath,
  normalizePath,
  relativePath,
} from "@/lib/path-utils"
import type { FileNode } from "@/types/case"

export interface TimelineWorkspaceFile {
  absolutePath: string
  relativePath: string
  name: string
  fingerprint: Awaited<ReturnType<typeof getFileFingerprint>>
}

function flattenFileTree(nodes: FileNode[]): FileNode[] {
  const output: FileNode[] = []
  for (const node of nodes) {
    if (!node.is_dir) {
      output.push(node)
    }
    if (node.children?.length) {
      output.push(...flattenFileTree(node.children))
    }
  }
  return output
}

export function getTimelineDirectoryPath(casePath: string): string {
  return normalizePath(joinPath(casePath, TIMELINE_DIRECTORY))
}

export async function listTimelineWorkspaceFiles(
  casePath: string,
): Promise<TimelineWorkspaceFile[]> {
  const directoryPath = getTimelineDirectoryPath(casePath)
  await createDirectory(directoryPath)
  const nodes = flattenFileTree(await listDirectory(directoryPath))
  const files = nodes
    .filter((node) => isTimelineSupportedFile(node.path))
    .map((node) => {
      const nextRelativePath = relativePath(casePath, node.path)
      return nextRelativePath
        ? {
            absolutePath: normalizePath(node.path),
            relativePath: normalizePath(nextRelativePath).replace(/^\/+/, ""),
            name: node.name,
          }
        : null
    })
    .filter((entry): entry is Omit<TimelineWorkspaceFile, "fingerprint"> => Boolean(entry))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"))

  return Promise.all(files.map(async (file) => ({
    ...file,
    fingerprint: await getFileFingerprint(file.absolutePath),
  })))
}

function buildHashedFileName(sourcePath: string, sha256: string, length: number): string {
  const extension = getTimelineFileExtension(sourcePath)
  const suffix = sha256.slice(0, length)
  return extension
    ? `${getFileStem(sourcePath)}-${suffix}.${extension}`
    : `${getFileStem(sourcePath)}-${suffix}`
}

function timelineFileContentsEqual(
  left: Awaited<ReturnType<typeof getFileFingerprint>>,
  right: Awaited<ReturnType<typeof getFileFingerprint>>,
): boolean {
  return left.sizeBytes === right.sizeBytes && left.sha256 === right.sha256
}

export async function ensureTimelineWorkspaceFile(
  casePath: string,
  sourcePath: string,
): Promise<{ absolutePath: string; relativePath: string; reused: boolean }> {
  if (!isTimelineSupportedFile(sourcePath)) {
    throw createAppError(
      "UNSUPPORTED_FORMAT",
      `时间线暂不支持 .${getTimelineFileExtension(sourcePath) || "unknown"} 文件。`,
    )
  }

  const normalizedSource = normalizePath(sourcePath)
  const existingRelative = relativePath(casePath, normalizedSource)
  if (
    existingRelative
    && (
      normalizePath(existingRelative) === TIMELINE_DIRECTORY
      || normalizePath(existingRelative).startsWith(`${TIMELINE_DIRECTORY}/`)
    )
  ) {
    return {
      absolutePath: normalizedSource,
      relativePath: normalizePath(existingRelative),
      reused: true,
    }
  }

  const timelineDirectory = getTimelineDirectoryPath(casePath)
  await createDirectory(timelineDirectory)
  const sourceFingerprint = await getFileFingerprint(normalizedSource)
  let destination = joinPath(timelineDirectory, basename(normalizedSource))

  if (await fileExists(destination)) {
    const destinationFingerprint = await getFileFingerprint(destination)
    if (timelineFileContentsEqual(sourceFingerprint, destinationFingerprint)) {
      return {
        absolutePath: normalizePath(destination),
        relativePath: normalizePath(relativePath(casePath, destination) ?? destination),
        reused: true,
      }
    }

    let availableDestination: string | null = null
    const lengths = [8, 12, 16, 24, 64]
    for (const length of lengths) {
      const candidate = joinPath(
        timelineDirectory,
        buildHashedFileName(normalizedSource, sourceFingerprint.sha256, length),
      )
      if (!(await fileExists(candidate))) {
        availableDestination = candidate
        break
      }
      const candidateFingerprint = await getFileFingerprint(candidate)
      if (timelineFileContentsEqual(sourceFingerprint, candidateFingerprint)) {
        return {
          absolutePath: normalizePath(candidate),
          relativePath: normalizePath(relativePath(casePath, candidate) ?? candidate),
          reused: true,
        }
      }
    }

    if (!availableDestination) {
      throw createAppError(
        "FILE_EXISTS",
        "时间线目录中存在同名冲突文件，无法安全生成新副本。",
        { hint: "请先整理 timeline/ 中的同名文件后重试。" },
      )
    }
    destination = availableDestination
  }

  await copyFile(normalizedSource, destination)
  return {
    absolutePath: normalizePath(destination),
    relativePath: normalizePath(relativePath(casePath, destination) ?? destination),
    reused: false,
  }
}

export async function deleteTimelineWorkspaceFile(
  casePath: string,
  filePath: string,
): Promise<string> {
  const normalized = normalizePath(filePath)
  const relative = relativePath(casePath, normalized)
  if (!relative || !normalizePath(relative).startsWith(`${TIMELINE_DIRECTORY}/`)) {
    throw createAppError("PATH_OUT_OF_CASE", "只能删除时间线文件目录中的文件。")
  }
  await deleteFile(normalized)
  return normalizePath(relative)
}

export function getTimelineRecordForFile(
  records: readonly TimelineFileRecord[],
  relativePathValue: string,
): TimelineFileRecord | undefined {
  return records.find((record) => record.relativePath === relativePathValue)
}
