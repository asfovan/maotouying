import { streamChat, type ChatMessage, type ToolCallRequest, type ToolDefinition } from "@/lib/llm-client"
import { stripEvidenceFileNames } from "@/lib/evidence-display"
import {
  assertWorkflowRunPermit,
  type WorkflowRunPermit,
} from "@/lib/workflow-authorization"
import { normalizePath } from "@/lib/path-utils"
import type { LlmConfig } from "@/stores/app-store"
import type { EvidenceBook, EvidenceGroup, ProofItem } from "@/types/evidence"
import { createAppError } from "@/lib/app-error"

export interface EvidenceMatchDocument {
  filePath: string
  fileName: string
  ocrText: string
}

export interface MatchedEvidenceEntry {
  name: string
  dates: string[]
  content: string
  filePaths: string[]
  isPlaceholder: boolean
}

interface MatchProofItemParams {
  llmConfig: LlmConfig
  proofItem: ProofItem
  group: EvidenceGroup
  book: EvidenceBook
  documents: EvidenceMatchDocument[]
  signal: AbortSignal
  permit: WorkflowRunPermit
}

const MATCH_RESULT_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "submit_evidence_match",
    description: "提交当前证明条目的证据匹配结果。若没有找到匹配材料，也必须返回 entries，并将 isPlaceholder 设为 true。",
    parameters: {
      type: "object",
      properties: {
        entries: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              dates: {
                type: "array",
                items: { type: "string" },
              },
              content: { type: "string" },
              filePaths: {
                type: "array",
                items: { type: "string" },
              },
              isPlaceholder: { type: "boolean" },
            },
            required: ["name", "dates", "content", "filePaths", "isPlaceholder"],
          },
        },
      },
      required: ["entries"],
    },
  },
}

function normalizeFilePath(value: string) {
  const normalized = normalizePath(value.trim().replace(/^\.\//, "")).replace(/^\/+/, "")
  if (!normalized) {
    return ""
  }

  return normalized.startsWith("evidence/") ? normalized : `evidence/${normalized}`
}

function stripCodeFence(content: string) {
  const trimmed = content.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced?.[1]?.trim() ?? trimmed
}

function parseJsonObject(content: string) {
  const normalized = stripCodeFence(content)
  const start = normalized.indexOf("{")
  const end = normalized.lastIndexOf("}")
  const candidate = start >= 0 && end >= start ? normalized.slice(start, end + 1) : normalized
  return JSON.parse(candidate) as Record<string, unknown>
}

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback
}

function asStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
}

function createPlaceholderEntry(proofItem: ProofItem): MatchedEvidenceEntry {
  return {
    name: "待补充",
    dates: [],
    content: `未找到能直接匹配“${proofItem.content}”的证据材料，请人工补充。`,
    filePaths: [],
    isPlaceholder: true,
  }
}

function normalizeMatchedEntries(payload: Record<string, unknown>, proofItem: ProofItem) {
  const entries = Array.isArray(payload.entries) ? payload.entries : []
  const normalizedEntries = entries
    .map((item) => {
      const entry = (item ?? {}) as Record<string, unknown>
      const dates = asStringArray(entry.dates)
      const filePaths = asStringArray(entry.filePaths).map(normalizeFilePath).filter(Boolean)
      const isPlaceholder = Boolean(entry.isPlaceholder) || filePaths.length === 0
      const name = asString(entry.name, isPlaceholder ? "待补充" : "未命名证据")
      const rawContent = asString(
        entry.content,
        isPlaceholder ? `未找到能直接匹配“${proofItem.content}”的证据材料，请人工补充。` : proofItem.content,
      )
      const content = stripEvidenceFileNames(rawContent, filePaths)

      return {
        name,
        dates,
        content,
        filePaths,
        isPlaceholder,
      } satisfies MatchedEvidenceEntry
    })
    .filter((entry) => entry.name || entry.content || entry.filePaths.length > 0)

  return normalizedEntries.length > 0 ? normalizedEntries : [createPlaceholderEntry(proofItem)]
}

function collapseWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim()
}

function buildDocumentContext(documents: EvidenceMatchDocument[]) {
  const sections: string[] = []
  let totalLength = 0

  for (const document of documents) {
    const excerpt = collapseWhitespace(document.ocrText).slice(0, 1200) || "（无 OCR 内容）"
    const section = [
      `文件路径：${document.filePath}`,
      `文件名：${document.fileName}`,
      `OCR 摘要：${excerpt}`,
    ].join("\n")

    if (totalLength + section.length > 24000) {
      break
    }

    sections.push(section)
    totalLength += section.length
  }

  return sections.join("\n\n---\n\n")
}

function buildMessages({
  proofItem,
  group,
  book,
  documents,
}: Omit<MatchProofItemParams, "llmConfig" | "signal" | "permit">): ChatMessage[] {
  const systemPrompt = [
    "你是一名法律助理，负责将证明条目与证据材料一一对应。",
    "你只能基于提供的证据材料清单和 OCR 摘要进行匹配，不得编造不存在的文件。",
    "输出时必须调用 submit_evidence_match。",
    "请提取：",
    "- 证据名称（正式名称，多文件用顿号分隔）",
    "- 日期（字符串数组）",
    "- 证据主要内容及证明对象（引用原文关键句，不超过 200 字；不要重复写文件名、文件路径、图片名或 evidence/ 前缀）",
    "- 匹配文件列表（相对案件根目录，必须以 evidence/ 开头）",
    "如果没有找到匹配材料，返回一条 isPlaceholder: true 的占位结果。",
    "如有多份独立材料无法合并，返回多条 entries。",
  ].join("\n")

  const userPrompt = [
    "证据册元信息：",
    `- 页眉（左）：${book.headerLeft ?? "未填写"}`,
    `- 页眉（右）：${book.headerRight ?? "未填写"}`,
    "",
    `当前证据组：第 ${group.groupNumber} 组`,
    `组级证明对象：${group.proves || "未填写"}`,
    `当前证明条目：${proofItem.sequence}. ${proofItem.content}`,
    "",
    "证据材料清单（含 OCR 摘要）：",
    buildDocumentContext(documents),
    "",
    "注意：'证据名称' 已承担材料名称表达，'证据主要内容及证明对象' 只写材料内容和证明作用，不要重复写文件名。",
    "",
    "请严格返回最适合该证明条目的 entries。",
  ].join("\n")

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ]
}

function parseToolPayload(toolCalls: ToolCallRequest[]) {
  const toolCall = toolCalls.find((call) => call.function.name === MATCH_RESULT_TOOL.function.name)
  if (!toolCall) {
    return null
  }

  return JSON.parse(toolCall.function.arguments) as Record<string, unknown>
}

export async function matchProofItem({
  llmConfig,
  proofItem,
  group,
  book,
  documents,
  signal,
  permit,
}: MatchProofItemParams): Promise<MatchedEvidenceEntry[]> {
  assertWorkflowRunPermit(permit, "evidence_book")
  if (documents.length === 0) {
    return [createPlaceholderEntry(proofItem)]
  }

  let assistantContent = ""
  let toolCalls: ToolCallRequest[] = []
  let streamError: Error | null = null
  let finishReason: "stop" | "tool_calls" | "length" | null = null

  await streamChat(
    llmConfig,
    buildMessages({ proofItem, group, book, documents }),
    {
      onToken: (token) => {
        assistantContent += token
      },
      onToolCalls: (calls) => {
        toolCalls = calls
      },
      onDone: () => {},
      onError: (error) => {
        streamError = error
      },
      onFinishReason: (reason) => {
        finishReason = reason
      },
    },
    {
      signal,
      tools: [MATCH_RESULT_TOOL],
    },
  )

  assertWorkflowRunPermit(permit, "evidence_book")

  if (streamError) {
    throw streamError
  }
  if (finishReason === "length") {
    throw createAppError(
      "INPUT_TOO_HEAVY",
      "证据匹配结果达到模型输出上限，当前证明条目未写入，避免保存不完整匹配。",
      { hint: "请减少单次候选材料数量或改用输出上限更高的模型后重试。" },
    )
  }

  const payload = parseToolPayload(toolCalls) ?? parseJsonObject(assistantContent)
  return normalizeMatchedEntries(payload, proofItem)
}
