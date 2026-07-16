import { listDirectoryEntries } from "@/commands/fs"
import { dirname, normalizePath } from "@/lib/path-utils"
import type { MessageReference } from "@/stores/chat-store"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { formatBytes, getExtension } from "@/lib/ai-tools/shared/common"

const DIRECTORY_PREVIEW_LIMIT = 20
const LIST_MAX_ENTRIES = 500

export async function buildMentionContext(
  mentions: MessageReference[],
  casePath: string,
  onProgress?: (message: string) => void,
): Promise<string> {
  if (mentions.length === 0) {
    return ""
  }

  const lines = [
    "用户在本轮持续引用以下路径：",
    "如果问题涉及引用文件的具体内容，必须先调用 read_file 读取，不得仅根据文件名猜测。PDF 的 read_file 会优先命中已有缓存；未命中时按需执行原生解析或分页 OCR，超长 PDF 不会默认一次读取全卷。",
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

    try {
      onProgress?.(`正在读取引用文件信息：${mention.title}`)
      const result = await listDirectoryEntries(dirname(path), {
        recursive: false,
        maxEntries: LIST_MAX_ENTRIES,
        maxDepth: 1,
      })
      const siblings = result.entries
      const current = siblings.find((item) => !item.is_dir && normalizePath(item.path) === path)
      lines.push(
        `- \`${label}\`（文件，${path}，大小 ${formatBytes(current?.size)}，扩展名 ${getExtension(path) || "无"}）`,
      )
    } catch {
      lines.push(`- \`${label}\`（文件，${path}）`)
    }
  }

  return lines.join("\n")
}
