import type { LlmConfig } from "@/stores/app-store"
import {
  streamChat,
  type ChatMessage,
  type ThinkingBlock,
  type ToolCallRequest,
  type ToolDefinition,
} from "@/lib/llm-client"
import { Semaphore } from "@/lib/concurrency"

const DOOM_LOOP_THRESHOLD = 3
const TOOL_CONCURRENCY_PER_NAME = 4
const SOFT_TOOL_ROUND_LIMIT = 5
const HARD_TOOL_ROUND_LIMIT = 15
const MORE_ROUNDS_MARKER = "[REQUEST_MORE_ROUNDS]"
const signatureEncoder = new TextEncoder()

interface RunConversationParams {
  config: LlmConfig
  messages: ChatMessage[]
  tools: ToolDefinition[]
  signal?: AbortSignal
  executeToolCall: (call: ToolCallRequest) => Promise<string>
  onAssistantContent?: (token: string, round: number) => void
  onAssistantThinkingBlocks?: (blocks: ThinkingBlock[], round: number) => void
  onToolCallDelta?: (call: ToolCallRequest, round: number) => void
  onAssistantToolCalls?: (
    calls: ToolCallRequest[],
    content: string,
    thinkingBlocks: ThinkingBlock[],
    round: number,
  ) => void
  onToolExecuting?: (call: ToolCallRequest, round: number, index: number, total: number) => void
  onToolResult?: (call: ToolCallRequest, result: string, round: number) => void
  onToolError?: (call: ToolCallRequest, error: string, round: number) => void
  onRoundComplete?: (round: number) => void
  onToolCallLimitExceeded?: (calls: ToolCallRequest[], content: string) => void
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
  return `{${entries.join(",")}}`
}

function canonicalToolArguments(argumentsText: string): string {
  try {
    return canonicalJson(JSON.parse(argumentsText) as unknown)
  } catch {
    return argumentsText.trim()
  }
}

async function sha1Hex(text: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    return text
  }

  const digest = await globalThis.crypto.subtle.digest("SHA-1", signatureEncoder.encode(text))
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

async function getToolCallSignature(call: ToolCallRequest): Promise<string> {
  return sha1Hex(`${call.function.name}:${canonicalToolArguments(call.function.arguments)}`)
}

function createDoomLoopResult(): string {
  return JSON.stringify({
    error: "DOOM_LOOP",
    message: "detected repeated tool call with identical arguments (3 times). aborted to avoid infinite loop. consider changing arguments or producing the final answer.",
  })
}

function createSoftLimitPrompt(limit: number): ChatMessage {
  return {
    role: "system",
    content: [
      `你已经使用了 ${limit} 轮工具调用。请决定：`,
      "1. 立刻产出最终结果（直接回答或调用产出物工具）",
      `2. 申请追加 ${SOFT_TOOL_ROUND_LIMIT} 轮（在回答开头放一行 ${MORE_ROUNDS_MARKER}，否则视为放弃追加）`,
    ].join("\n"),
  }
}

function createToolLimitFinalAnswerPrompt(limit: number): ChatMessage {
  return {
    role: "system",
    content: [
      `工具调用已达到 ${limit} 轮上限，本轮新的工具调用不会执行。`,
      "请立即基于已经取得的上下文和工具结果给出最终回答。",
      "如果信息不足，请说明已经完成的核查、缺少的信息，以及建议用户如何缩小任务；不要再调用工具或申请追加轮次。",
    ].join("\n"),
  }
}

function stripMoreRoundsMarker(content: string): string {
  return content.trimStart().startsWith(MORE_ROUNDS_MARKER)
    ? content.replace(/^\s*\[REQUEST_MORE_ROUNDS\]\s*/, "")
    : content
}

export async function runConversation({
  config,
  messages,
  tools,
  signal,
  executeToolCall,
  onAssistantContent,
  onAssistantThinkingBlocks,
  onToolCallDelta,
  onAssistantToolCalls,
  onToolExecuting,
  onToolResult,
  onToolError,
  onRoundComplete,
  onToolCallLimitExceeded,
}: RunConversationParams): Promise<void> {
  const conversationMessages = [...messages]
  const repeatedToolCalls = new Map<string, number>()
  const semaphoresByToolName = new Map<string, Semaphore>()
  let currentSoftLimit = SOFT_TOOL_ROUND_LIMIT

  for (let round = 1; round <= HARD_TOOL_ROUND_LIMIT; round += 1) {
    let assistantContent = ""
    let thinkingBlocks: ThinkingBlock[] = []
    let toolCalls: ToolCallRequest[] = []
    let streamError: Error | null = null
    const hardFinalRound = round === HARD_TOOL_ROUND_LIMIT
    const softLimitDecisionRound = round > currentSoftLimit

    if (softLimitDecisionRound) {
      conversationMessages.push(createSoftLimitPrompt(currentSoftLimit))
    }

    await streamChat(
      config,
      conversationMessages,
      {
        onToken: (token) => {
          assistantContent += token
          onAssistantContent?.(token, round)
        },
        onThinkingBlocks: (blocks) => {
          thinkingBlocks = blocks
          if (blocks.length > 0) {
            onAssistantThinkingBlocks?.(blocks, round)
          }
        },
        onToolCallDelta: (call) => {
          onToolCallDelta?.(call, round)
        },
        onToolCalls: (calls) => {
          toolCalls = calls
        },
        onDone: () => {},
        onError: (error) => {
          streamError = error
        },
      },
      {
        signal,
        tools,
        ...(hardFinalRound ? { toolChoice: "none" as const } : {}),
      },
    )

    if (streamError) {
      throw streamError
    }
    if (signal?.aborted) {
      return
    }

    if (thinkingBlocks.length > 0) {
      onAssistantThinkingBlocks?.(thinkingBlocks, round)
    }

    const requestedMoreRounds =
      softLimitDecisionRound && assistantContent.trimStart().startsWith(MORE_ROUNDS_MARKER)
    if (requestedMoreRounds) {
      currentSoftLimit = Math.min(currentSoftLimit + SOFT_TOOL_ROUND_LIMIT, HARD_TOOL_ROUND_LIMIT)
      assistantContent = stripMoreRoundsMarker(assistantContent)
    }

    if (toolCalls.length === 0) {
      if (requestedMoreRounds && round < HARD_TOOL_ROUND_LIMIT) {
        conversationMessages.push({
          role: "system",
          content: `追加工具轮次已批准，当前上限为 ${currentSoftLimit} 轮。请继续完成任务。`,
        })
        onRoundComplete?.(round)
        continue
      }

      onRoundComplete?.(round)
      return
    }

    if (hardFinalRound || (softLimitDecisionRound && !requestedMoreRounds)) {
      onToolCallLimitExceeded?.(toolCalls, assistantContent)
      conversationMessages.push(createToolLimitFinalAnswerPrompt(currentSoftLimit))

      let finalStreamError: Error | null = null
      let finalThinkingBlocks: ThinkingBlock[] = []
      await streamChat(
        config,
        conversationMessages,
        {
          onToken: (token) => {
            onAssistantContent?.(token, round)
          },
          onThinkingBlocks: (blocks) => {
            finalThinkingBlocks = blocks
            if (blocks.length > 0) {
              onAssistantThinkingBlocks?.(blocks, round)
            }
          },
          onToolCallDelta: () => {},
          onToolCalls: () => {},
          onDone: () => {},
          onError: (error) => {
            finalStreamError = error
          },
        },
        {
          signal,
          tools,
          toolChoice: "none",
        },
      )

      if (finalStreamError) {
        throw finalStreamError
      }
      if (signal?.aborted) {
        return
      }
      if (finalThinkingBlocks.length > 0) {
        onAssistantThinkingBlocks?.(finalThinkingBlocks, round)
      }
      onRoundComplete?.(round)
      return
    }

    onAssistantToolCalls?.(toolCalls, assistantContent, thinkingBlocks, round)
    conversationMessages.push({
      role: "assistant",
      content: assistantContent,
      tool_calls: toolCalls,
      thinkingBlocks,
    })

    const preparedToolCalls = await Promise.all(
      toolCalls.map(async (call) => {
        const signature = await getToolCallSignature(call)
        const count = (repeatedToolCalls.get(signature) ?? 0) + 1
        repeatedToolCalls.set(signature, count)
        return {
          call,
          doomLoop: count >= DOOM_LOOP_THRESHOLD,
        }
      }),
    )

    const toolResults = await Promise.all(
      preparedToolCalls.map(async ({ call, doomLoop }, index) => {
        if (doomLoop) {
          const result = createDoomLoopResult()
          onToolResult?.(call, result, round)
          return {
            call,
            content: result,
          }
        }

        const toolName = call.function.name
        const semaphore = semaphoresByToolName.get(toolName) ?? new Semaphore(TOOL_CONCURRENCY_PER_NAME)
        semaphoresByToolName.set(toolName, semaphore)
        await semaphore.acquire()
        onToolExecuting?.(call, round, index + 1, toolCalls.length)

        try {
          const result = await executeToolCall(call)
          onToolResult?.(call, result, round)
          return {
            call,
            content: result,
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          onToolError?.(call, message, round)
          return {
            call,
            content: JSON.stringify({ error: message }),
          }
        } finally {
          semaphore.release()
        }
      }),
    )

    for (const toolResult of toolResults) {
      conversationMessages.push({
        role: "tool",
        tool_call_id: toolResult.call.id,
        content: toolResult.content,
      })
    }

    if (signal?.aborted) {
      return
    }

    onRoundComplete?.(round)
  }
}
