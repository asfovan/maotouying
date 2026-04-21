import { readFile, writeFile, createDirectory } from "@/commands/fs"
import { basename, dirname, joinPath } from "@/lib/path-utils"

export interface DraftVersion {
  id: string
  label: string
  createdAt: string
}

const MAX_VERSIONS = 50

function versionsDir(filePath: string): string {
  const stem = basename(filePath).replace(/\.[^.]+$/, "")
  return joinPath(dirname(filePath), ".versions", stem)
}

function metaPath(filePath: string): string {
  return joinPath(versionsDir(filePath), "versions.json")
}

export async function listVersions(filePath: string): Promise<DraftVersion[]> {
  try {
    return JSON.parse(await readFile(metaPath(filePath))) as DraftVersion[]
  } catch {
    return []
  }
}

export async function saveVersion(filePath: string, label: string): Promise<DraftVersion> {
  const dir = versionsDir(filePath)
  await createDirectory(dir)

  const versions = await listVersions(filePath)
  const nextIndex =
    versions.reduce((max, version) => {
      const matched = /^v(\d+)$/.exec(version.id)
      return matched ? Math.max(max, Number(matched[1])) : max
    }, 0) + 1
  const id = `v${nextIndex}`
  const version: DraftVersion = { id, label, createdAt: new Date().toISOString() }

  await writeFile(joinPath(dir, `${id}.md`), await readFile(filePath))

  const updated = [...versions, version].slice(-MAX_VERSIONS)
  await writeFile(metaPath(filePath), JSON.stringify(updated, null, 2))
  return version
}

export async function readVersion(filePath: string, versionId: string): Promise<string> {
  return readFile(joinPath(versionsDir(filePath), `${versionId}.md`))
}

export async function deleteVersion(filePath: string, versionId: string): Promise<void> {
  const versions = await listVersions(filePath)
  await writeFile(
    metaPath(filePath),
    JSON.stringify(versions.filter((v) => v.id !== versionId), null, 2),
  )
}
