import { getPdfFileInfo, listDirectory, listDirectoryEntries } from "@/commands/fs"
import { getPdfPageCount } from "@/commands/documents"
import type { MessageReference } from "@/stores/chat-store"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { formatBytes } from "@/lib/ai-tools/shared/common"
import { dirname, getFileExtension, getFileName } from "@/lib/path-utils"

const DIRECTORY_PREVIEW_LIMIT = 20
const PDF_PAGE_COUNT_TIMEOUT_MS = 5_000

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timeoutId = globalThis.setTimeout(() => resolve(null), timeoutMs)
      }),
    ])
  } catch {
    return null
  } finally {
    if (timeoutId !== undefined) globalThis.clearTimeout(timeoutId)
  }
}

async function getMentionFileSize(path: string, extension: string): Promise<number | null> {
  if (extension === "pdf") {
    return getPdfFileInfo(path).then((info) => info.sizeBytes).catch(() => null)
  }
  try {
    const entries = await listDirectory(dirname(path))
    const entry = entries.find((candidate) => !candidate.is_dir && candidate.name === getFileName(path))
    return typeof entry?.size === "number" ? entry.size : null
  } catch {
    return null
  }
}

export async function buildMentionContext(
  mentions: MessageReference[],
  casePath: string,
  onProgress?: (message: string) => void,
  mode: "general_chat" | "workflow_command" = "general_chat",
): Promise<string> {
  if (mentions.length === 0) {
    return ""
  }

  const lines = mode === "workflow_command"
    ? [
        "用户在本轮工作流命令中引用以下目标文件：",
        "这些文件是本轮工作流唯一允许处理的目标；工具参数必须使用下列规范化绝对路径，不得根据文件名猜测或扩大范围。",
      ]
    : [
        "用户在本轮持续引用以下路径：",
        "这些引用是本轮唯一允许新增读取的案件文件范围；不得回退扫描 materials/、案件根目录或其他未引用路径。",
        "如果问题涉及引用文件的具体内容，必须先通过工具读取，不得仅根据文件名猜测。普通单点或指定页段问题使用 read_file；用户表达通读全部内容的意图时使用 run_batch_analysis(scope=file)。PDF 的 read_file 会优先命中已有缓存；未命中时按需执行原生解析或分页 OCR，超长 PDF 不会默认一次读取全卷。",
      ]

  for (const mention of mentions) {
    const path = await assertWithinCase(mention.path, casePath)
    const label = mention.kind === "directory" ? `@${mention.title}/` : `@${mention.title}`

    if (mention.kind === "directory") {
      try {
        onProgress?.(`正在读取引用目录：${mention.title}`)
        const result = await listDirectoryEntries(path, {
          recursive: false,
          maxEntries: DIRECTORY_PREVIEW_LIMIT + 1,
          maxDepth: 1,
        })
        const children = result.entries
        const total = result.truncated ? result.total : children.length
        lines.push(
          `- \`${label}\`（文件夹，${path}，包含 ${total} 项${result.truncated ? "以上" : ""}）`,
        )

        for (const child of children.slice(0, DIRECTORY_PREVIEW_LIMIT)) {
          lines.push(`  - ${child.name}${child.is_dir ? "/" : ""} (${formatBytes(child.size)})`)
        }

        if (result.truncated || children.length > DIRECTORY_PREVIEW_LIMIT) {
          lines.push(`  - ...（此处仅列前 ${DIRECTORY_PREVIEW_LIMIT} 项）`)
        }
      } catch {
        lines.push(`- \`${label}\`（文件夹，${path}）`)
      }
      continue
    }

    onProgress?.(`正在整理引用文件：${mention.title}`)
    const extension = getFileExtension(path)
    const [sizeBytes, pageCount] = await Promise.all([
      getMentionFileSize(path, extension),
      extension === "pdf"
        ? withTimeout(getPdfPageCount(path), PDF_PAGE_COUNT_TIMEOUT_MS)
        : Promise.resolve(null),
    ])
    const facts = [
      "文件",
      path,
      `扩展名 ${extension || "无"}`,
      typeof sizeBytes === "number" ? `大小 ${formatBytes(sizeBytes)}` : "大小未知",
      ...(extension === "pdf"
        ? [typeof pageCount === "number" ? `共 ${pageCount} 页` : "页数未知"]
        : []),
    ]
    lines.push(`- \`${label}\`（${facts.join("，")}）`)
  }

  return lines.join("\n")
}
