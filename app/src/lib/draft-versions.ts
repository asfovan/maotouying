import { createDirectory, readFile, writeFile } from "@/commands/fs"
import { basename, dirname, joinPath } from "@/lib/path-utils"

export interface SavedVersion {
  id: string
  label: string
  createdAt: string
}

export type DraftVersion = SavedVersion

const MAX_VERSIONS = 50

function versionsDir(filePath: string): string {
  const stem = basename(filePath).replace(/\.[^.]+$/, "")
  return joinPath(dirname(filePath), ".versions", stem)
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
  try {
    return JSON.parse(await readFile(metaPath(filePath))) as SavedVersion[]
  } catch {
    return []
  }
}

export async function saveVersion(filePath: string, label: string): Promise<SavedVersion> {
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

  await writeFile(versionFilePath(filePath, id), await readFile(filePath))

  const updated = [...versions, version].slice(-MAX_VERSIONS)
  await writeFile(metaPath(filePath), JSON.stringify(updated, null, 2))
  return version
}

export async function readVersion(filePath: string, versionId: string): Promise<string> {
  return readFile(versionFilePath(filePath, versionId))
}

export async function deleteVersion(filePath: string, versionId: string): Promise<void> {
  const versions = await listVersions(filePath)
  await writeFile(
    metaPath(filePath),
    JSON.stringify(versions.filter((v) => v.id !== versionId), null, 2),
  )
}
