import { readFile, writeFile } from "@/commands/fs"
import { createAppError, isFileNotFoundError } from "@/lib/app-error"
import { normalizePath } from "@/lib/path-utils"

export async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  const normalizedPath = normalizePath(path)
  let raw: string

  try {
    raw = await readFile(normalizedPath)
  } catch (error) {
    if (isFileNotFoundError(error)) {
      return fallback
    }
    throw error
  }

  try {
    return JSON.parse(raw) as T
  } catch (error) {
    throw createAppError(
      "JSON_PARSE",
      "无法解析案件数据文件：" + normalizedPath + "。原文件和 .bak 备份均已保留。",
      {
        hint: "请停止继续编辑该模块，并从 .bak 恢复或联系技术支持。",
        cause: error,
      },
    )
  }
}

export async function writeJsonFile(path: string, value: unknown): Promise<void> {
  const normalizedPath = normalizePath(path)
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
