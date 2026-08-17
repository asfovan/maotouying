import { createContext, useContext } from "react"
import type { CaseFileLink } from "@/lib/case-file-reference"

export interface CaseFileLinker {
  /** 行内代码文本 → 案件内真实存在的文档；不是文档时返回 null。 */
  resolveInlineCode: (raw: string) => CaseFileLink | null
  open: (absolutePath: string) => void
}

/**
 * 让聊天正文里的行内代码路径变成可点击文件芯片的开关。
 *
 * 默认 null，所以公告、客服提示、大文档预览等复用同一个 markdown 渲染器的地方
 * 行为完全不变，也不会新增任何 store 订阅。只有聊天面板会提供 value。
 */
export const CaseFileLinkContext = createContext<CaseFileLinker | null>(null)

export function useCaseFileLinker(): CaseFileLinker | null {
  return useContext(CaseFileLinkContext)
}
