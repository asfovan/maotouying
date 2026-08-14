import { appDataDir } from "@tauri-apps/api/path"
import { authorizeExternalPath, deleteFile, readFile, writeFile } from "@/commands/fs"
import { isFileNotFoundError } from "@/lib/app-error"
import { joinPath, normalizePath } from "@/lib/path-utils"
import type {
  MemoryDocument,
  MemoryScope,
  MemoryTarget,
  MemoryWriteResult,
} from "@/types/memory"

export const CASE_MEMORY_FILE = ".zhenguo/memory.md"
export const LEGACY_CASE_MEMORY_FILE = ".zhenguo/memory.json"
export const EMPTY_MEMORY_REVISION = "empty"
export const MAX_MEMORY_FILE_BYTES = 1024 * 1024

export class StaleMemoryRevisionError extends Error {
  currentRevision: string

  constructor(currentRevision: string) {
    super("记忆文件已被修改，请重新加载后再保存。")
    this.name = "StaleMemoryRevisionError"
    this.currentRevision = currentRevision
  }
}

function assertTarget(target: MemoryTarget): void {
  if (target.scope === "case" && !target.casePath) {
    throw new Error("缺少案件记忆路径。")
  }
  if (target.scope === "global" && (!Number.isInteger(target.userId) || (target.userId ?? 0) <= 0)) {
    throw new Error("全局记忆需要登录账号。")
  }
}

function assertMemoryContent(content: string): void {
  const bytes = new TextEncoder().encode(content).length
  if (bytes > MAX_MEMORY_FILE_BYTES) {
    throw new Error("记忆文件不能超过 1 MB。")
  }
}

async function hashContent(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")
}

export function getCaseMemoryFilePath(casePath: string): string {
  return joinPath(normalizePath(casePath), CASE_MEMORY_FILE)
}

// 全局记忆存放在应用数据目录，不属于任何案件根，因此必须显式授权一次，
// 否则收紧后的 read_file/write_file 会以 PATH_OUT_OF_CASE 拒绝访问。
let globalMemoryRootAuthorization: Promise<void> | null = null

async function authorizeGlobalMemoryRoot(): Promise<void> {
  globalMemoryRootAuthorization ??= authorizeExternalPath(
    joinPath(await appDataDir(), "memory"),
    "readWrite",
  ).catch((error) => {
    globalMemoryRootAuthorization = null
    throw error
  })
  return globalMemoryRootAuthorization
}

export function resetGlobalMemoryAuthorizationForTests(): void {
  globalMemoryRootAuthorization = null
}

export async function getGlobalMemoryFilePath(userId: number): Promise<string> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("全局记忆需要登录账号。")
  await authorizeGlobalMemoryRoot()
  return joinPath(await appDataDir(), "memory", "users", String(userId), "memory.md")
}

async function targetPath(target: MemoryTarget): Promise<string> {
  assertTarget(target)
  return target.scope === "case"
    ? getCaseMemoryFilePath(target.casePath!)
    : getGlobalMemoryFilePath(target.userId!)
}

export async function removeLegacyCaseMemory(casePath: string): Promise<void> {
  const path = joinPath(normalizePath(casePath), LEGACY_CASE_MEMORY_FILE)
  try {
    await deleteFile(path)
  } catch (error) {
    if (!isFileNotFoundError(error)) throw error
  }
}

async function readMemoryFile(scope: MemoryScope, path: string): Promise<MemoryDocument> {
  let content: string
  try {
    content = await readFile(path)
  } catch (error) {
    if (!isFileNotFoundError(error)) throw error
    content = ""
  }
  return {
    scope,
    path,
    content,
    revision: content ? await hashContent(content) : EMPTY_MEMORY_REVISION,
  }
}

export async function readCaseMemory(casePath: string): Promise<MemoryDocument> {
  await removeLegacyCaseMemory(casePath)
  return readMemoryFile("case", getCaseMemoryFilePath(casePath))
}

export async function readGlobalMemory(userId: number): Promise<MemoryDocument> {
  return readMemoryFile("global", await getGlobalMemoryFilePath(userId))
}

export async function readMemory(target: MemoryTarget): Promise<MemoryDocument> {
  assertTarget(target)
  return target.scope === "case"
    ? readCaseMemory(target.casePath!)
    : readGlobalMemory(target.userId!)
}

const mutationQueues = new Map<string, Promise<void>>()

function targetKey(target: MemoryTarget): string {
  return target.scope === "case"
    ? `case:${normalizePath(target.casePath ?? "")}`
    : `global:${target.userId ?? ""}`
}

function queueMutation<T>(target: MemoryTarget, operation: () => Promise<T>): Promise<T> {
  const key = targetKey(target)
  const previous = mutationQueues.get(key) ?? Promise.resolve()
  const result = previous.then(operation)
  const tracked = result.then(() => undefined, () => undefined)
  mutationQueues.set(key, tracked)
  void tracked.finally(() => {
    if (mutationQueues.get(key) === tracked) mutationQueues.delete(key)
  })
  return result
}

async function writeMemoryUnchecked(
  target: MemoryTarget,
  content: string,
  expectedRevision: string,
  beforeWrite?: () => void,
): Promise<MemoryWriteResult> {
  assertMemoryContent(content)
  const current = await readMemory(target)
  if (current.revision !== expectedRevision) {
    throw new StaleMemoryRevisionError(current.revision)
  }
  beforeWrite?.()
  const path = await targetPath(target)
  await writeFile(path, content)
  const document: MemoryDocument = {
    scope: target.scope,
    path,
    content,
    revision: content ? await hashContent(content) : EMPTY_MEMORY_REVISION,
  }
  return {
    document,
    previousRevision: current.revision,
    updatedAt: new Date().toISOString(),
    bytesWritten: new TextEncoder().encode(content).length,
  }
}

export async function writeMemory(
  target: MemoryTarget,
  content: string,
  expectedRevision: string,
  beforeWrite?: () => void,
): Promise<MemoryWriteResult> {
  assertTarget(target)
  return queueMutation(target, () => writeMemoryUnchecked(target, content, expectedRevision, beforeWrite))
}

export async function appendMemory(
  target: MemoryTarget,
  addition: string,
): Promise<MemoryWriteResult> {
  const normalizedAddition = addition.trim()
  if (!normalizedAddition) throw new Error("记忆内容不能为空。")
  assertTarget(target)
  return queueMutation(target, async () => {
    const current = await readMemory(target)
    const content = current.content.trim()
      ? `${current.content.trimEnd()}\n\n---\n\n${normalizedAddition}\n`
      : `${normalizedAddition}\n`
    return writeMemoryUnchecked(target, content, current.revision)
  })
}

export function resetMemoryStoreForTests(): void {
  mutationQueues.clear()
}
