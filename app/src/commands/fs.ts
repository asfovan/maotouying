import { invoke } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"
import type { Case, CaseMetadata, FileNode } from "@/types/case"
import type { CaseImportTarget } from "@/lib/material-import"
import { CANCELLED_MESSAGE, createAppError, isFileNotFoundError } from "@/lib/app-error"
import { basename, dirname, joinPath, normalizePath } from "@/lib/path-utils"
import { createRequestId } from "@/lib/request-id"
import contractSnapshots from "../../contract-snapshots.json"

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

export async function readPdfFileBytes(path: string): Promise<Uint8Array> {
  const response = await invoke<ArrayBuffer | ArrayBufferView | number[]>(
    "read_pdf_file_bytes",
    { path },
  )
  const bytes = normalizeBinaryIpcResponse(response)

  if (
    bytes.length < 5
    || bytes[0] !== 0x25
    || bytes[1] !== 0x50
    || bytes[2] !== 0x44
    || bytes[3] !== 0x46
    || bytes[4] !== 0x2d
  ) {
    throw new TypeError("读取结果不是有效的 PDF 二进制数据")
  }
  return bytes
}

export interface PdfFileInfo {
  sizeBytes: number
}

export async function getPdfFileInfo(path: string): Promise<PdfFileInfo> {
  return invoke<PdfFileInfo>("get_pdf_file_info", { path })
}

export async function readPdfFileRange(
  path: string,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const response = await invoke<ArrayBuffer | ArrayBufferView | number[]>(
    "read_pdf_file_range",
    { path, offset, length },
  )
  return normalizeBinaryIpcResponse(response)
}

function normalizeBinaryIpcResponse(
  response: ArrayBuffer | ArrayBufferView | number[],
): Uint8Array {
  if (response instanceof ArrayBuffer) {
    return new Uint8Array(response)
  }
  if (ArrayBuffer.isView(response)) {
    return new Uint8Array(response.buffer, response.byteOffset, response.byteLength)
  }
  if (Array.isArray(response)) {
    return Uint8Array.from(response)
  }
  throw new TypeError("PDF 二进制 IPC 返回了无法识别的数据类型")
}

export async function writeFile(path: string, contents: string): Promise<void> {
  return invoke<void>("write_file", { path, contents })
}

export async function writeFileBytes(path: string, data: string): Promise<void> {
  return invoke<void>("write_file_bytes", { path, data })
}

export async function writeCaseFile(
  casePath: string,
  path: string,
  contents: string,
  overwrite = false,
): Promise<void> {
  return invoke<void>("write_case_file", {
    casePath,
    path,
    contents,
    overwrite,
  })
}

export async function writeCaseFileIfFingerprint(
  casePath: string,
  path: string,
  contents: string,
  expected: FileFingerprint,
): Promise<FileFingerprint> {
  return invoke<FileFingerprint>("write_case_file_if_fingerprint", {
    casePath,
    path,
    contents,
    expected,
  })
}

export async function writeCaseFileBytes(
  casePath: string,
  path: string,
  data: string,
  overwrite = false,
): Promise<void> {
  return invoke<void>("write_case_file_bytes", {
    casePath,
    path,
    data,
    overwrite,
  })
}

export async function listDirectory(path: string): Promise<FileNode[]> {
  return invoke<FileNode[]>("list_directory", { path })
}

export interface DirectoryEntriesResult {
  entries: FileNode[]
  truncated: boolean
  total: number
  depthLimitReached?: boolean
  issues?: DirectoryEntryIssue[]
}

export interface DirectoryEntryIssue {
  path: string
  message: string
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
    maxEntries: options.maxEntries,
    maxDepth: options.maxDepth,
  })
}

export async function canonicalizePath(path: string): Promise<string> {
  return invoke<string>("canonicalize_path", { path })
}

export async function authorizeCaseAssets(casePath: string): Promise<void> {
  return invoke<void>("authorize_case_assets", { casePath })
}

export async function authorizeExternalPath(
  path: string,
  access: "read" | "write" | "readWrite",
): Promise<void> {
  return invoke<void>("authorize_external_path", { path, access })
}

export interface TextFileRangeResult {
  text: string
  totalBytes: number
  nextOffset: number
}

export interface FileFingerprint {
  sizeBytes: number
  modifiedNs: string
  sha256: string
}

export async function getFileFingerprint(path: string): Promise<FileFingerprint> {
  return invoke<FileFingerprint>("get_file_fingerprint", { path })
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
  page?: number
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

export async function cancelSearchRequest(requestId: string): Promise<void> {
  await invoke<void>("cancel_search_request", { requestId })
}

export async function searchInDirectory(
  path: string,
  query: string,
  caseSensitive = false,
  maxResults = 50,
  casePath?: string,
  options: SearchInDirectoryOptions = {},
): Promise<SearchDirectoryResult> {
  const requestId = options.signal || options.onProgress ? createRequestId("search") : undefined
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
    throw createAppError("ABORTED", CANCELLED_MESSAGE)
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
      caseSensitive,
      maxResults,
      casePath,
      requestId,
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

export const CASE_SYSTEM_DIRS = contractSnapshots.caseSystemDirectories
  .filter((directory) => directory !== ".zhenguo")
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

function parseCaseMetadata(raw: string, metadataPath: string): CaseMetadata {
  let metadata: Partial<CaseMetadata> | null
  try {
    metadata = JSON.parse(raw) as Partial<CaseMetadata> | null
  } catch (error) {
    throw createAppError(
      "JSON_PARSE",
      `案件元数据无法解析：${metadataPath}。原文件和 .bak 备份均已保留。`,
      {
        hint: "请从 case.json.bak 恢复，或联系技术支持。",
        cause: error,
      },
    )
  }

  if (
    !metadata
    || typeof metadata.name !== "string"
    || !metadata.name.trim()
    || typeof metadata.created_at !== "string"
  ) {
    throw createAppError(
      "JSON_PARSE",
      `案件元数据结构无效：${metadataPath}。`,
      { hint: "请从 case.json.bak 恢复，或联系技术支持。" },
    )
  }

  return {
    name: metadata.name,
    case_number: typeof metadata.case_number === "string" ? metadata.case_number : undefined,
    case_type: typeof metadata.case_type === "string" ? metadata.case_type : undefined,
    created_at: metadata.created_at,
    updated_at: typeof metadata.updated_at === "string" ? metadata.updated_at : metadata.created_at,
    version: typeof metadata.version === "number" ? metadata.version : 1,
  }
}

async function readCaseMetadata(metadataPath: string): Promise<CaseMetadata | null> {
  let raw: string
  try {
    raw = await readFile(metadataPath)
  } catch (error) {
    if (isFileNotFoundError(error)) {
      return null
    }
    throw error
  }
  return parseCaseMetadata(raw, metadataPath)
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
  await authorizeExternalPath(parentDir, "readWrite")
  const created = await invoke<Case>("create_case", {
    parentDir,
    name,
    caseNumber,
    caseType,
  })
  const normalizedCreated = {
    ...created,
    path: normalizeCasePath(created.path),
  }
  await authorizeCaseAssets(normalizedCreated.path)
  return normalizedCreated
}

export async function openCase(path: string): Promise<Case> {
  const normalizedPath = normalizeCasePath(path)
  await authorizeExternalPath(normalizedPath, "read")
  const entries = await listDirectory(normalizedPath)
  const metadataPath = `${normalizedPath}/.zhenguo/case.json`
  const metadata = await readCaseMetadata(metadataPath)

  if (metadata) {
    await authorizeCaseAssets(normalizedPath)
    return {
      name: metadata.name,
      path: normalizedPath,
      caseNumber: metadata.case_number,
      caseType: metadata.case_type,
      createdAt: metadata.created_at,
    }
  }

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

  await authorizeCaseAssets(normalizedPath)
  return {
    name: basename(normalizedPath),
    path: normalizedPath,
    createdAt: new Date().toISOString(),
  }
}

export async function updateCaseMetadata(
  casePath: string,
  patch: Partial<Pick<Case, "caseNumber" | "caseType">>,
): Promise<Case> {
  const normalizedPath = normalizeCasePath(casePath)
  const metadataPath = `${normalizedPath}/.zhenguo/case.json`
  const now = new Date().toISOString()

  const existingMetadata = await readCaseMetadata(metadataPath)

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

  await writeCaseFile(
    normalizedPath,
    metadataPath,
    JSON.stringify(nextMetadata, null, 2),
    existingMetadata !== null,
  )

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
  await authorizeExternalPath(sourceFile, "read")
  const destination = joinPath(casePath, target, basename(sourceFile))
  await copyFile(sourceFile, destination)
  return destination
}

export async function importMaterialDirectory(
  casePath: string,
  sourceDirectory: string,
  target: CaseImportTarget = "materials",
): Promise<string[]> {
  await authorizeExternalPath(sourceDirectory, "read")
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
