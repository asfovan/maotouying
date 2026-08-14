import type { ChatMessage } from "@/lib/llm-client"
import { streamChat } from "@/lib/llm-client"
import type { LlmConfig } from "@/stores/app-store"
import { CANCELLED_MESSAGE, createAppError } from "@/lib/app-error"

export function stripPkulawCodeFence(content: string) {
  const trimmed = content.trim()
  const fenced = /^```(?:json|markdown|md)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return fenced?.[1]?.trim() ?? trimmed
}

export async function collectPkulawTextResponse(
  config: LlmConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
) {
  let response = ""
  let streamError: Error | null = null
  let finishReason: "stop" | "tool_calls" | "length" | null = null
  await streamChat(
    config,
    messages,
    {
      onToken: (token) => { response += token },
      onDone: () => {},
      onError: (error) => { streamError = error },
      onFinishReason: (reason) => { finishReason = reason },
    },
    { signal, timeoutMs: 120_000 },
  )
  if (signal.aborted) throw createAppError("ABORTED", CANCELLED_MESSAGE)
  if (streamError) throw streamError
  if (finishReason === "length") {
    throw new Error("模型输出不完整，请缩小处理范围后重试")
  }
  return response
}

export async function collectPkulawStructuredResponse(
  config: LlmConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = stripPkulawCodeFence(
    await collectPkulawTextResponse(config, messages, signal),
  )
  const start = response.indexOf("{")
  const end = response.lastIndexOf("}")
  const candidate = start >= 0 && end >= start
    ? response.slice(start, end + 1)
    : response
  const parsed = JSON.parse(candidate) as unknown
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("模型未返回有效的结构化参数")
  }
  return parsed as Record<string, unknown>
}
