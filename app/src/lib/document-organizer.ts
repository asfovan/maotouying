import { createAppError } from "@/lib/app-error"
import type { ChatMessage } from "@/lib/llm-client"

const EMPTY_OR_UNAVAILABLE_TEXTS = new Set([
  "（扫描件，需要 OCR 才能提取文字）",
  "（OCR 未提取到可读文本）",
])

export function ensureOrganizableDocumentText(text: string): string {
  const trimmed = text.trim()

  if (!trimmed || EMPTY_OR_UNAVAILABLE_TEXTS.has(trimmed)) {
    throw createAppError("FILE_IO", "未能提取到可整理的正文。", {
      hint: "请确认文件包含可读文本；扫描件请先启用 OCR。",
    })
  }

  return trimmed
}

export function buildDocumentOrganizationMessages(
  fileLabel: string,
  extractedText: string,
  segment?: { index: number; total: number },
): ChatMessage[] {
  const systemPrompt = [
    "你是猫头鹰法律文档整理助手。",
    "你的任务是把已经提取出的原始正文整理为适合律师继续编辑的 Markdown 草稿。",
    "要求：",
    "1. 不补充事实，不虚构内容，不输出法律结论。",
    "2. 完整保留原文信息、逻辑顺序和表述，只做轻量整理；禁止摘要、概括、合并或省略任何正文条目。",
    "3. 清理 OCR 或正文提取噪声，例如错误断行、重复页眉页脚、孤立页码、异常空格。",
    "4. 尽量恢复标题、段落、编号、列表、表格；表格中的金额、日期、姓名、账号及每个单元格内容必须保留，无法可靠恢复表格时改成逐项清晰列表。",
    "5. 对无法可靠辨认的片段，用 [原文存疑] 标记，不要擅自猜测。",
    "6. 只返回最终 Markdown，不要解释、不要加前言。",
    "7. 除无信息的格式标签、重复页眉页脚和孤立页码外，整理后可见文字总量应与原文接近。",
  ].join("\n")

  const segmentInstructions = segment && segment.total > 1
    ? [
        `当前分段：${segment.index}/${segment.total}`,
        "只整理当前分段，不补写分段之外的内容，也不要添加代表整份文档的总标题或前言。",
      ]
    : []

  const userPrompt = [
    "请整理以下文档正文，并直接输出 Markdown 草稿。",
    `文件：${fileLabel}`,
    ...segmentInstructions,
    "",
    "[原始正文开始]",
    extractedText,
    "[原始正文结束]",
  ].join("\n")

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ]
}

export function normalizeOrganizedDocumentMarkdown(markdown: string): string {
  const trimmed = markdown.trim()
  if (!trimmed) {
    return ""
  }

  const fencedMatch = trimmed.match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/i)
  const cleaned = (fencedMatch?.[1] ?? trimmed).trim()
  const unescapedStrong = cleaned.replace(/\\\*\\\*([^*\n]+?)\\\*\\\*/g, "**$1**")
  const normalizedStrongSpacing = unescapedStrong.replace(
    /(\*\*[^*\n]+?\*\*)(?=[\u4e00-\u9fffA-Za-z0-9])/g,
    "$1 ",
  )

  return normalizedStrongSpacing.replace(/\n{3,}/g, "\n\n")
}
