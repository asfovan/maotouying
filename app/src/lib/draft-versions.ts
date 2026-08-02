import { createDirectory, deleteFile, readFile, writeFile } from "@/commands/fs"
import { toAppError } from "@/lib/app-error"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { basename, dirname, joinPath } from "@/lib/path-utils"

export interface SavedVersion {
  id: string
  label: string
  createdAt: string
}

export type DraftVersion = SavedVersion

const MAX_VERSIONS = 50

function versionsDir(filePath: string): string {
  return joinPath(dirname(filePath), ".versions", basename(filePath))
}

function versionFilePath(filePath: string, versionId: string): string {
  const extMatch = /\.[^.]+$/.exec(basename(filePath))
  const ext = extMatch?.[0] ?? ".md"
  return joinPath(versionsDir(filePath), `${versionId}${ext}`)
}

function metaPath(filePath: string): string {
  return joinPath(versionsDir(filePath), "versions.json")
}

export async function listVersions(filePath: string): Promise<SavedVersion[]> {
  const versions = await readJsonFile<unknown[]>(metaPath(filePath), [])
  return versions.filter((value): value is SavedVersion => {
    const version = value as Partial<SavedVersion> | null
    return Boolean(
      version
      && typeof version.id === "string"
      && typeof version.label === "string"
      && typeof version.createdAt === "string",
    )
  })
}

async function removeVersionFile(filePath: string, versionId: string): Promise<void> {
  try {
    await deleteFile(versionFilePath(filePath, versionId))
  } catch (error) {
    if (toAppError(error).code !== "FILE_NOT_FOUND") {
      throw error
    }
  }
}

export async function saveVersionContent(
  filePath: string,
  label: string,
  content: string,
): Promise<SavedVersion> {
  const dir = versionsDir(filePath)
  await createDirectory(dir)

  const versions = await listVersions(filePath)
  const nextIndex =
    versions.reduce((max, version) => {
      const matched = /^v(\d+)$/.exec(version.id)
      return matched ? Math.max(max, Number(matched[1])) : max
    }, 0) + 1
  const id = `v${nextIndex}`
  const version: SavedVersion = { id, label, createdAt: new Date().toISOString() }

  const savedVersionPath = versionFilePath(filePath, id)
  await writeFile(savedVersionPath, content)

  const updated = [...versions, version].slice(-MAX_VERSIONS)
  try {
    await writeJsonFile(metaPath(filePath), updated)
  } catch (error) {
    await removeVersionFile(filePath, id).catch(() => {})
    throw error
  }

  const retainedIds = new Set(updated.map((item) => item.id))
  for (const removed of versions.filter((item) => !retainedIds.has(item.id))) {
    await removeVersionFile(filePath, removed.id)
  }
  return version
}

export async function saveVersion(filePath: string, label: string): Promise<SavedVersion> {
  return saveVersionContent(filePath, label, await readFile(filePath))
}

export async function readVersion(filePath: string, versionId: string): Promise<string> {
  return readFile(versionFilePath(filePath, versionId))
}

export async function deleteVersion(filePath: string, versionId: string): Promise<void> {
  const versions = await listVersions(filePath)
  await writeJsonFile(metaPath(filePath), versions.filter((version) => version.id !== versionId))
  await removeVersionFile(filePath, versionId)
}
