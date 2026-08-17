import { FOLDER_SKILL_SUPPORTED_EXTENSIONS } from "@/lib/folder-skill-types"
import {
  getFileExtension,
  getFileName,
  joinPath,
  normalizePath,
  normalizePathForComparison,
  relativePath,
  resolvePath,
} from "@/lib/path-utils"
import type { FileNode } from "@/types/case"

/**
 * 允许被识别为案件文档的扩展名。
 *
 * 可以放得比较宽，因为真正的把关是「必须存在于案件文件树里」——模型顺口提到的
 * `package.json`、`README.md` 会因为不在案件内而被拒。
 */
export const CASE_FILE_REF_EXTENSIONS: ReadonlySet<string> = new Set([
  ...FOLDER_SKILL_SUPPORTED_EXTENSIONS,
  "doc",
  "ppt",
  "rtf",
  "gif",
  "webp",
  "bmp",
  "tif",
  "tiff",
  "heic",
  "heif",
  "wps",
  "et",
  "dps",
])

/**
 * 裸文件名（不含目录）按唯一 basename 回退解析。这是唯一可能开错文件的分支，
 * 已用重名歧义判断保护；需要整体关掉时把这个常量改成 false 即可。
 */
const RESOLVE_BARE_BASENAME = true

/** 路径里不该出现的字符：命中任意一个就说明这是命令、代码或表达式，不是路径。 */
const NON_PATH_CHARS = /[<>|"*?`$;&(){}[\]=,'\n]/

const MAX_REFERENCE_LENGTH = 260

export interface CaseFileLink {
  /** 案件内相对路径，用于展示。 */
  path: string
  /** 已解析的绝对路径，用于打开。 */
  absolutePath: string
}

export interface CaseFileIndex {
  byPath: Set<string>
  /** basename → 绝对路径；重名时为 null，表示有歧义、不解析。 */
  byBasename: Map<string, string | null>
}

const indexCache = new WeakMap<readonly FileNode[], CaseFileIndex>()

function walk(nodes: readonly FileNode[], index: CaseFileIndex): void {
  for (const node of nodes) {
    if (node.is_dir) {
      walk(node.children ?? [], index)
      continue
    }
    index.byPath.add(normalizePathForComparison(node.path))
    const key = normalizePathForComparison(getFileName(node.path))
    index.byBasename.set(key, index.byBasename.has(key) ? null : normalizePath(node.path))
  }
}

/**
 * 把案件文件树压成两张查找表。`list_directory` 返回的是深度 30 的完整递归树，
 * 所以这里能一次建好索引；用 WeakMap 按树引用缓存，每次 setFileTree 只走一遍 O(n)。
 */
export function buildCaseFileIndex(fileTree: readonly FileNode[]): CaseFileIndex {
  const cached = indexCache.get(fileTree)
  if (cached) return cached

  const index: CaseFileIndex = { byPath: new Set(), byBasename: new Map() }
  walk(fileTree, index)
  indexCache.set(fileTree, index)
  return index
}

function looksAbsolute(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value)
}

/**
 * 把一个路径字符串解析成案件内的绝对路径，不校验文件是否真实存在。
 *
 * 卡片使用这一条：它们拿到的是工具返回的真实路径，可能是相对也可能是绝对，
 * 而且可能指向 `.zhenguo/memory.md` 这类点开头、不会出现在文件树里的文件。
 */
export function resolveCaseFilePath(raw: string, casePath: string | null): CaseFileLink | null {
  if (!casePath) return null
  const trimmed = normalizePath(raw.trim())
  if (!trimmed) return null

  const absolute = resolvePath(looksAbsolute(trimmed) ? trimmed : joinPath(casePath, trimmed))
  const relative = relativePath(casePath, absolute)
  if (relative === null || relative === "") return null

  return { path: relative, absolutePath: absolute }
}

/**
 * 判断一段行内代码是不是「案件里某个真实存在的文档」。
 *
 * 只在聊天正文里使用，宁可漏判也不能误判：识别错了会把命令、代码片段渲染成
 * 可点击的文件芯片，而漏判只是退回今天的普通行内代码。
 */
export function parseInlineCodeFileReference(
  raw: string,
  options: { casePath: string | null; index: CaseFileIndex },
): CaseFileLink | null {
  const { casePath, index } = options
  if (!casePath) return null

  let candidate = raw.trim()
  if (!candidate || candidate.length > MAX_REFERENCE_LENGTH) return null
  // 含任何空白就不是路径：挡掉 `npm run build`、`const x = 1`，也顺带挡掉多行代码块。
  if (/\s/.test(candidate)) return null
  if (candidate.startsWith("-")) return null
  if (candidate.includes("://")) return null
  if (!/^[A-Za-z]:[\\/]/.test(candidate) && /^[a-z][a-z0-9+.-]*:/i.test(candidate)) return null

  // 去掉 @提及前缀、./ 前缀，以及本仓已在用的 `path:0-32768` 行号区间和 #锚点。
  candidate = candidate.replace(/^@/, "").replace(/^\.\//, "")
  candidate = candidate.replace(/:\d+(-\d+)?$/, "").replace(/#.*$/, "")
  if (!candidate) return null
  if (NON_PATH_CHARS.test(candidate)) return null

  if (!CASE_FILE_REF_EXTENSIONS.has(getFileExtension(candidate))) return null

  const resolved = resolveCaseFilePath(candidate, casePath)
  if (resolved && index.byPath.has(normalizePathForComparison(resolved.absolutePath))) {
    return resolved
  }

  // 模型在正文里通常只写文件名，所以补一条唯一 basename 回退；重名一律不解析。
  if (RESOLVE_BARE_BASENAME && !candidate.includes("/") && !candidate.includes("\\")) {
    const match = index.byBasename.get(normalizePathForComparison(candidate))
    if (match) return resolveCaseFilePath(match, casePath)
  }

  return null
}
