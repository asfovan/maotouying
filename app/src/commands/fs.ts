import { invoke } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"
import type { Case, CaseMetadata, FileNode } from "@/types/case"
import type { CaseImportTarget } from "@/lib/material-import"
import { createAppError } from "@/lib/app-error"
import { basename, dirname, joinPath, normalizePath } from "@/lib/path-utils"

export async function readFile(path: string): Promise<string> {
  return invoke<string>("read_file", { path })
}

export async function readDocxFileBytes(path: string): Promise<ArrayBuffer> {
  const base64 = await invoke<string>("read_docx_file_bytes", { path })
  const binary = globalThis.atob(base64)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }

  return bytes.buffer
}

export async function writeFile(path: string, contents: string): Promise<void> {
  return invoke<void>("write_file", { path, contents })
}

export async function writeFileBytes(path: string, data: string): Promise<void> {
  return invoke<void>("write_file_bytes", { path, data })
}

export async function listDirectory(path: string): Promise<FileNode[]> {
  return invoke<FileNode[]>("list_directory", { path })
}

export interface DirectoryEntriesResult {
  entries: FileNode[]
  truncated: boolean
  total: number
}

export interface ListDirectoryEntriesOptions {
  recursive?: boolean
  maxEntries?: number
  maxDepth?: number
}

export async function listDirectoryEntries(
  path: string,
  options: ListDirectoryEntriesOptions = {},
): Promise<DirectoryEntriesResult> {
  return invoke<DirectoryEntriesResult>("list_directory_entries", {
    path,
    recursive: options.recursive,
    max_entries: options.maxEntries,
    max_depth: options.maxDepth,
  })
}

export async function canonicalizePath(path: string): Promise<string> {
  return invoke<string>("canonicalize_path", { path })
}

export interface TextFileRangeResult {
  text: string
  totalBytes: number
  nextOffset: number
}

export async function readTextFileRange(
  path: string,
  offset: number,
  limit: number,
): Promise<TextFileRangeResult> {
  return invoke<TextFileRangeResult>("read_text_file_range", { path, offset, limit })
}

export interface SearchMatch {
  file: string
  line: number
  text: string
}

export interface SkippedFile {
  path: string
  reason: string
}

export interface SearchDirectoryResult {
  matches: SearchMatch[]
  truncated: boolean
  total: number
  scanned_files: number
  skipped_files: SkippedFile[]
}

interface SearchDirectoryProgressPayload {
  requestId: string
  message: string
  scannedFiles: number
  currentFile?: string | null
}

export interface SearchInDirectoryOptions {
  signal?: AbortSignal
  onProgress?: (message: string) => void
}

function createSearchRequestId(): string {
  return `search_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

export async function cancelSearchRequest(requestId: string): Promise<void> {
  await invoke<void>("cancel_search_request", { request_id: requestId })
}

export async function searchInDirectory(
  path: string,
  query: string,
  caseSensitive = false,
  maxResults = 50,
  casePath?: string,
  options: SearchInDirectoryOptions = {},
): Promise<SearchDirectoryResult> {
  const requestId = options.signal || options.onProgress ? createSearchRequestId() : undefined
  let unlisten: UnlistenFn | null = null

  if (requestId && options.onProgress) {
    unlisten = await listen<SearchDirectoryProgressPayload>(
      "search-directory-progress",
      (event) => {
        if (event.payload.requestId !== requestId) {
          return
        }
        options.onProgress?.(event.payload.message)
      },
    )
  }

  if (options.signal?.aborted) {
    unlisten?.()
    throw createAppError("ABORTED", "操作已取消。")
  }

  let settled = false
  const abortHandler = () => {
    if (requestId && !settled) {
      void cancelSearchRequest(requestId).catch(() => {})
    }
  }

  options.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    return await invoke<SearchDirectoryResult>("search_in_directory", {
      path,
      query,
      case_sensitive: caseSensitive,
      max_results: maxResults,
      case_path: casePath,
      request_id: requestId,
    })
  } finally {
    settled = true
    options.signal?.removeEventListener("abort", abortHandler)
    unlisten?.()
  }
}

async function findPathEntry(path: string): Promise<FileNode | null> {
  try {
    const entries = await listDirectory(dirname(path))
    return entries.find((entry) => entry.name === basename(path)) ?? null
  } catch {
    return null
  }
}

export async function pathExists(path: string): Promise<boolean> {
  return Boolean(await findPathEntry(path))
}

export async function fileExists(path: string): Promise<boolean> {
  const entry = await findPathEntry(path)
  return Boolean(entry && !entry.is_dir)
}

export async function copyFile(
  source: string,
  destination: string
): Promise<void> {
  return invoke("copy_file", { source, destination })
}

export async function copyDirectory(
  source: string,
  destination: string
): Promise<string[]> {
  return invoke<string[]>("copy_directory", { source, destination })
}

export async function preprocessFile(path: string): Promise<string> {
  return invoke<string>("preprocess_file", { path })
}

export async function deleteFile(path: string): Promise<void> {
  return invoke("delete_file", { path })
}

export async function createDirectory(path: string): Promise<void> {
  return invoke<void>("create_directory", { path })
}

const CASE_SYSTEM_DIRS = ["materials", "evidence", "drafts", "notes", "exports"] as const
const CASE_WORKSPACE_MARKER_DIRS = ["drafts", "evidence"] as const

function normalizeCasePath(path: string): string {
  return normalizePath(path).replace(/\/+$/, "")
}

function hasCaseWorkspaceMarkers(entries: FileNode[]): boolean {
  const directoryNames = new Set(
    entries
      .filter((entry) => entry.is_dir)
      .map((entry) => entry.name),
  )

  return CASE_WORKSPACE_MARKER_DIRS.every((dirName) => directoryNames.has(dirName))
}

export async function ensureCaseSubdirs(casePath: string): Promise<void> {
  const p = normalizeCasePath(casePath)
  await Promise.all([
    ...CASE_SYSTEM_DIRS.map((dirName) => createDirectory(`${p}/${dirName}`)),
    createDirectory(`${p}/.zhenguo`),
  ])
}

export async function createCase(
  parentDir: string,
  name: string,
  caseNumber?: string,
  caseType?: string,
): Promise<Case> {
  const casePath = normalizeCasePath(`${parentDir}/${name}`)

  await createDirectory(casePath)
  await ensureCaseSubdirs(casePath)

  const now = new Date().toISOString()
  const metadata: CaseMetadata = {
    name,
    case_number: caseNumber || undefined,
    case_type: caseType || undefined,
    created_at: now,
    updated_at: now,
    version: 1,
  }

  await writeFile(
    `${casePath}/.zhenguo/case.json`,
    JSON.stringify(metadata, null, 2),
  )

  return {
    name,
    path: casePath,
    caseNumber: caseNumber || undefined,
    caseType: caseType || undefined,
    createdAt: now,
  }
}

export async function openCase(path: string): Promise<Case> {
  const normalizedPath = normalizeCasePath(path)
  const entries = await listDirectory(normalizedPath)

  try {
    const raw = await readFile(`${normalizedPath}/.zhenguo/case.json`)
    const metadata = JSON.parse(raw) as CaseMetadata
    return {
      name: metadata.name,
      path: normalizedPath,
      caseNumber: metadata.case_number,
      caseType: metadata.case_type,
      createdAt: metadata.created_at,
    }
  } catch {
    if (!hasCaseWorkspaceMarkers(entries)) {
      throw createAppError(
        "FILE_IO",
        `所选目录不是猫头鹰案件目录：${normalizedPath}。`,
        {
          hint:
            "猫头鹰案件目录需要同时包含 drafts/ 和 evidence/ 子目录；"
            + "新文件夹请回到欢迎页使用「新建案件」初始化。",
        },
      )
    }

    return {
      name: basename(normalizedPath),
      path: normalizedPath,
      createdAt: new Date().toISOString(),
    }
  }
}

export async function updateCaseMetadata(
  casePath: string,
  patch: Partial<Pick<Case, "caseNumber" | "caseType">>,
): Promise<Case> {
  const normalizedPath = normalizeCasePath(casePath)
  const metadataPath = `${normalizedPath}/.zhenguo/case.json`
  const now = new Date().toISOString()

  let existingMetadata: CaseMetadata | null = null

  try {
    const raw = await readFile(metadataPath)
    existingMetadata = JSON.parse(raw) as CaseMetadata
  } catch {
    existingMetadata = null
  }

  const nextMetadata: CaseMetadata = {
    name: existingMetadata?.name ?? basename(normalizedPath),
    case_number:
      patch.caseNumber !== undefined
        ? patch.caseNumber.trim() || undefined
        : existingMetadata?.case_number,
    case_type:
      patch.caseType !== undefined
        ? patch.caseType.trim() || undefined
        : existingMetadata?.case_type,
    created_at: existingMetadata?.created_at ?? now,
    updated_at: now,
    version: (existingMetadata?.version ?? 0) + 1,
  }

  await writeFile(metadataPath, JSON.stringify(nextMetadata, null, 2))

  return {
    name: nextMetadata.name,
    path: normalizedPath,
    caseNumber: nextMetadata.case_number,
    caseType: nextMetadata.case_type,
    createdAt: nextMetadata.created_at,
  }
}

export async function importMaterial(
  casePath: string,
  sourceFile: string,
  target: CaseImportTarget = "materials",
): Promise<string> {
  const destination = joinPath(casePath, target, basename(sourceFile))
  await copyFile(sourceFile, destination)
  return destination
}

export async function importMaterialDirectory(
  casePath: string,
  sourceDirectory: string,
  target: CaseImportTarget = "materials",
): Promise<string[]> {
  const destination = joinPath(casePath, target, basename(sourceDirectory))
  return copyDirectory(sourceDirectory, destination)
}

export async function saveAssistantContent(
  casePath: string,
  target: "drafts" | "notes",
  filename: string,
  content: string,
): Promise<string> {
  const destination = joinPath(casePath, target, filename)
  await writeFile(destination, content)
  return destination
}
