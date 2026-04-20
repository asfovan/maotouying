import { createDirectory, readFile, writeFile } from "@/commands/fs"
import { dirname, normalizePath } from "@/lib/path-utils"

export async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(normalizePath(path))
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function writeJsonFile(path: string, value: unknown): Promise<void> {
  const normalizedPath = normalizePath(path)
  await createDirectory(dirname(normalizedPath)).catch(() => {})
  await writeFile(normalizedPath, JSON.stringify(value, null, 2))
}

export function nextId(prefix: string, existing: string[]): string {
  const maxValue = existing.reduce((max, id) => {
    const match = id.match(new RegExp(`^${prefix}-(\\d+)$`))
    if (!match) {
      return max
    }

    const current = Number(match[1])
    return Number.isFinite(current) ? Math.max(max, current) : max
  }, 0)

  return `${prefix}-${String(maxValue + 1).padStart(3, "0")}`
}
