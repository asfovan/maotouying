import { canonicalizePath, listDirectory } from "@/commands/fs"
import { useAppStore } from "@/stores/app-store"
import type { FileNode } from "@/types/case"
import {
  getFileName,
  joinPath,
  normalizePath,
  relativePath,
  resolvePath,
} from "@/lib/path-utils"

const CASE_OUTPUT_ROOTS = new Set(["materials", "evidence", "timeline", "drafts", "notes", "exports", ".zhenguo"])
const CREATE_DRAFT_ROOTS = new Set(["drafts", "notes"])
const FILE_PATH_WITH_EXTENSION = /^(.*?\.[A-Za-z0-9]{1,8})(?:[\s\u3000].*)?$/

async function tryCanonicalize(path: string): Promise<string | null> {
  try {
    return await canonicalizePath(path)
  } catch {
    return null
  }
}

function isAbsolutePath(path: string): boolean {
  return /^([A-Za-z]:\/|\/)/.test(path)
}

function buildFallbackRelativePaths(normalizedInputPath: string): string[] {
  if (!normalizedInputPath || isAbsolutePath(normalizedInputPath)) {
    return []
  }

  const cleaned = normalizedInputPath.replace(/^\/+/, "")
  const candidates = new Set<string>([cleaned])

  if (!cleaned.startsWith("materials/")) {
    candidates.add(`materials/${cleaned}`)
  }

  if (!cleaned.startsWith("evidence/")) {
    candidates.add(`evidence/${cleaned}`)
  }

  if (!cleaned.startsWith("timeline/")) {
    candidates.add(`timeline/${cleaned}`)
  }

  if (!cleaned.startsWith("notes/")) {
    candidates.add(`notes/${cleaned}`)
  }

  if (!cleaned.startsWith("drafts/")) {
    candidates.add(`drafts/${cleaned}`)
  }

  if (!cleaned.startsWith("exports/")) {
    candidates.add(`exports/${cleaned}`)
  }

  return Array.from(candidates)
}

function flattenNodes(
  nodes: FileNode[],
  entries: Array<{ path: string; is_dir: boolean }> = [],
): Array<{ path: string; is_dir: boolean }> {
  for (const node of nodes) {
    entries.push({
      path: normalizePath(node.path),
      is_dir: node.is_dir,
    })

    if (node.children?.length) {
      flattenNodes(node.children, entries)
    }
  }

  return entries
}

function findCasePathFallback(
  normalizedInputPath: string,
  casePath: string,
): string | null {
  if (!normalizedInputPath || isAbsolutePath(normalizedInputPath)) {
    return null
  }

  const normalizedCasePath = normalizePath(casePath).replace(/\/+$/, "")
  const activeCase = useAppStore.getState().currentCase
  const activeCasePath = activeCase ? normalizePath(activeCase.path).replace(/\/+$/, "") : null
  const tree = useAppStore.getState().fileTree
  if (activeCasePath !== normalizedCasePath || tree.length === 0) {
    return null
  }

  const cleaned = normalizedInputPath.replace(/^\/+/, "")
  const entries = flattenNodes(tree)
    .map((entry) => ({
      ...entry,
      relative: relativePath(normalizedCasePath, entry.path) ?? entry.path,
    }))
    .sort((a, b) => a.relative.length - b.relative.length)

  const directMatch = entries.find((entry) => entry.relative === cleaned)
  if (directMatch) {
    return directMatch.path
  }

  const suffixMatch = entries.find(
    (entry) => entry.relative.endsWith(`/${cleaned}`) || getFileName(entry.relative) === cleaned,
  )
  return suffixMatch?.path ?? null
}

export async function assertWithinCase(path: string, casePath: string): Promise<string> {
  const normalizedInputPath = normalizeToolPathInput(path, casePath)
  const targetCandidates = isAbsolutePath(normalizedInputPath)
    ? [normalizedInputPath]
    : buildFallbackRelativePaths(normalizedInputPath).map((candidate) => joinPath(casePath, candidate))
  const resolvedCasePathRaw = await canonicalizePath(casePath)
  let resolvedTargetPathRaw: string | null = null

  for (const candidate of targetCandidates) {
    resolvedTargetPathRaw = await tryCanonicalize(candidate)
    if (resolvedTargetPathRaw) {
      break
    }
  }

  if (!resolvedTargetPathRaw) {
    const fallbackPath = findCasePathFallback(normalizedInputPath, casePath)
    if (fallbackPath) {
      resolvedTargetPathRaw = await tryCanonicalize(fallbackPath)
    }
  }

  if (!resolvedTargetPathRaw) {
    throw new Error(`路径不存在：${normalizedInputPath}`)
  }

  const resolvedCasePath = resolvePath(normalizePath(resolvedCasePathRaw)).replace(/\/+$/, "")
  const resolvedTargetPath = resolvePath(normalizePath(resolvedTargetPathRaw)).replace(/\/+$/, "")

  if (
    resolvedTargetPath !== resolvedCasePath &&
    !resolvedTargetPath.startsWith(`${resolvedCasePath}/`)
  ) {
    throw new Error("路径越权：只能读取当前案件目录内的文件")
  }

  return resolvedTargetPath
}

export function normalizeToolPathInput(inputPath: string, casePath: string): string {
  let normalized = normalizePath(inputPath)
    .split("\n")[0]
    .trim()

  const normalizedCasePath = normalizePath(casePath)
  const casePathIndex = normalized.indexOf(normalizedCasePath)
  if (casePathIndex >= 0) {
    normalized = normalized.slice(casePathIndex)
  }

  normalized = normalized
    .replace(/[`"'“”‘’]/g, "")
    .replace(/^@+/, "")
    .replace(/[，。！？；]+$/g, "")
    .trim()

  const fileMatch = normalized.match(FILE_PATH_WITH_EXTENSION)
  if (fileMatch?.[1]) {
    return fileMatch[1]
  }

  return normalized
}

export function startsWithCaseRoot(relative: string, root: string): boolean {
  return relative === root || relative.startsWith(`${root}/`)
}

export function getTopLevelSegment(relative: string): string {
  return relative.split("/")[0] ?? ""
}

function defaultCreateDraftRelativePath(relative: string): string {
  const topLevel = getTopLevelSegment(relative)
  if (CASE_OUTPUT_ROOTS.has(topLevel)) {
    return relative
  }

  return joinPath("drafts", relative)
}

export async function getCanonicalCaseRoot(casePath: string): Promise<string> {
  return resolvePath(normalizePath(await canonicalizePath(casePath))).replace(/\/+$/, "")
}

export async function resolveCaseTargetPath(
  inputPath: string,
  casePath: string,
  options: { defaultToDraft?: boolean } = {},
): Promise<{ path: string; relative: string; caseRoot: string }> {
  const normalizedInputPath = normalizeToolPathInput(inputPath, casePath)
  const caseRoot = await getCanonicalCaseRoot(casePath)
  const relativeInput = isAbsolutePath(normalizedInputPath)
    ? null
    : (options.defaultToDraft
      ? defaultCreateDraftRelativePath(normalizedInputPath.replace(/^\/+/, ""))
      : normalizedInputPath.replace(/^\/+/, ""))
  const targetCandidate = relativeInput === null
    ? normalizedInputPath
    : joinPath(caseRoot, relativeInput)
  const targetPath = resolvePath(normalizePath(targetCandidate)).replace(/\/+$/, "")

  if (targetPath !== caseRoot && !targetPath.startsWith(`${caseRoot}/`)) {
    throw new Error("路径越权：只能写入当前案件目录内的文件")
  }

  const relative = relativePath(caseRoot, targetPath)
  if (relative === null || !relative || relative.endsWith("/")) {
    throw new Error("工具参数 path 必须指向案件目录内的文件")
  }

  return {
    path: targetPath,
    relative,
    caseRoot,
  }
}

export function assertCreateDraftTarget(relative: string): void {
  const topLevel = getTopLevelSegment(relative)
  if (!CREATE_DRAFT_ROOTS.has(topLevel)) {
    throw new Error("权限拒绝：create_draft 只能写入 drafts/ 或 notes/")
  }
}

export function assertOverwriteDraftTarget(relative: string): void {
  if (!startsWithCaseRoot(relative, "drafts")) {
    throw new Error("权限拒绝：overwrite_draft 只能覆盖 drafts/ 内已存在草稿")
  }
}

export async function refreshCaseFiles(casePath: string): Promise<void> {
  const appStore = useAppStore.getState()
  appStore.bumpDataVersion()

  if (appStore.currentCase && normalizePath(appStore.currentCase.path) === normalizePath(casePath)) {
    appStore.setFileTree(await listDirectory(casePath))
  }
}
