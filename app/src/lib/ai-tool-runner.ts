import type { LlmConfig } from "@/stores/app-store"
import {
  streamChat,
  type ChatMessage,
  type ThinkingBlock,
  type ToolCallRequest,
  type ToolDefinition,
} from "@/lib/llm-client"
import { normalizeLlmAccessError } from "@/lib/llm-access"
import { Semaphore } from "@/lib/concurrency"
import {
  compactToolResultForBudget,
  createOmittedToolResultForBudget,
  getToolResultByteLength,
  TOOL_RESULT_LLM_HISTORY_MAX_BYTES,
} from "@/lib/tool-result-budget"
import { LlmContextBudgetExceededError } from "@/lib/llm-context-budget"

const DOOM_LOOP_THRESHOLD = 3
const TOOL_CONCURRENCY_PER_NAME = 4
export const SOFT_TOOL_ROUND_LIMIT = 5
export const HARD_TOOL_ROUND_LIMIT = 15
const ACTIVE_TOOL_RESULT_CHAIN_MAX_BYTES = 96 * 1024
const signatureEncoder = new TextEncoder()

interface RunConversationParams {
  config: LlmConfig
  messages: ChatMessage[]
  tools: ToolDefinition[]
  initialToolChoice?: "auto" | "none" | "required"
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
  onRoundComplete?: (round: number, hardLimit: number) => void
  onToolCallLimitExceeded?: (info: {
    calls: ToolCallRequest[]
    content: string
    round: number
    hardLimit: number
    reason: "hard_limit"
  }) => void
  onOutputContinuation?: (attempt: number) => void
}

export interface RunConversationResult {
  finishReason: "stop" | "tool_calls" | "length" | null
  autoContinued: boolean
  incomplete: boolean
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

function createRepeatedFailureResult(): string {
  return JSON.stringify({
    error: "REPEATED_TOOL_FAILURE",
    message: "the same tool call already failed in this request and was not retried automatically. use the completed partial result, change the arguments, or explain the limitation to the user.",
  })
}

function createSoftLimitPrompt(limit: number): ChatMessage {
  return {
    role: "system",
    content: [
      `你已经使用了 ${limit} 轮工具调用，系统已在总计 ${HARD_TOOL_ROUND_LIMIT} 轮的硬预算内自动允许继续。`,
      "请先检查尚未处理的文件或步骤；同一轮尽量批量调用多个工具，不要一轮只处理一个文件。",
      "如果已有信息足够，请立即产出最终结果；如果仍需工具，请继续调用，无需输出任何续轮标记。",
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

function createOutputContinuationPrompt(): ChatMessage {
  return {
    role: "system",
    content: [
      "上一段回答因输出 token 上限被截断。",
      "请从断点处无缝继续，只输出尚未完成的正文；不要重复已经输出的内容，不要解释续写原因，也不要调用工具。",
    ].join("\n"),
  }
}

function isContextBudgetExceeded(error: unknown): boolean {
  return error instanceof LlmContextBudgetExceededError
}

function parseToolArguments(argumentsText: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(argumentsText) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

export async function runConversation({
  config,
  messages,
  tools,
  initialToolChoice,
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
  onOutputContinuation,
}: RunConversationParams): Promise<RunConversationResult> {
  const conversationMessages = [...messages]
  const repeatedToolCalls = new Map<string, number>()
  const failedToolCallSignatures = new Set<string>()
  const semaphoresByToolName = new Map<string, Semaphore>()
  let activeToolResultBytes = 0
  let lastToolCalls: ToolCallRequest[] = []
  let lastAssistantContent = ""

  for (let round = 1; round <= HARD_TOOL_ROUND_LIMIT; round += 1) {
    let assistantContent = ""
    let thinkingBlocks: ThinkingBlock[] = []
    let toolCalls: ToolCallRequest[] = []
    let finishReason: "stop" | "tool_calls" | "length" | null = null
    let streamError: Error | null = null
    const crossedSoftBoundary = round > 1 && (round - 1) % SOFT_TOOL_ROUND_LIMIT === 0

    if (crossedSoftBoundary) {
      conversationMessages.push(createSoftLimitPrompt(round - 1))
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
        onFinishReason: (reason) => {
          finishReason = reason
        },
        onDone: () => {},
        onError: (error) => {
          streamError = error
        },
      },
      {
        signal,
        tools,
        ...(round === 1 && initialToolChoice ? { toolChoice: initialToolChoice } : {}),
      },
    )

    if (streamError) {
      throw streamError
    }
    if (signal?.aborted) {
      return { finishReason, autoContinued: false, incomplete: false }
    }

    if (thinkingBlocks.length > 0) {
      onAssistantThinkingBlocks?.(thinkingBlocks, round)
    }

    if (toolCalls.length === 0) {
      onRoundComplete?.(round, HARD_TOOL_ROUND_LIMIT)
      if (finishReason !== "length") {
        return { finishReason: finishReason ?? "stop", autoContinued: false, incomplete: false }
      }

      conversationMessages.push({
        role: "assistant",
        content: assistantContent,
        thinkingBlocks,
      })
      conversationMessages.push(createOutputContinuationPrompt())
      onOutputContinuation?.(1)

      let continuationError: Error | null = null
      let continuationFinishReason: "stop" | "tool_calls" | "length" | null = null
      await streamChat(
        config,
        conversationMessages,
        {
          onToken: (token) => onAssistantContent?.(token, round),
          onThinkingBlocks: (blocks) => {
            if (blocks.length > 0) {
              onAssistantThinkingBlocks?.(blocks, round)
            }
          },
          onToolCallDelta: () => {},
          onToolCalls: () => {},
          onFinishReason: (reason) => {
            continuationFinishReason = reason
          },
          onDone: () => {},
          onError: (error) => {
            continuationError = error
          },
        },
        {
          signal,
          tools,
          toolChoice: "none",
        },
      )

      if (continuationError) {
        if (isContextBudgetExceeded(continuationError)) {
          return { finishReason: "length", autoContinued: true, incomplete: true }
        }
        throw continuationError
      }
      return {
        finishReason: continuationFinishReason ?? "stop",
        autoContinued: true,
        incomplete: continuationFinishReason === "length",
      }
    }

    lastToolCalls = toolCalls
    lastAssistantContent = assistantContent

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
          signature,
          doomLoop: count >= DOOM_LOOP_THRESHOLD,
        }
      }),
    )

    const toolResults = await Promise.all(
      preparedToolCalls.map(async ({ call, signature, doomLoop }, index) => {
        if (failedToolCallSignatures.has(signature)) {
          const result = createRepeatedFailureResult()
          onToolResult?.(call, result, round)
          return {
            call,
            content: result,
          }
        }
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
          const accessError = normalizeLlmAccessError(error)
          if (accessError) {
            throw accessError
          }
          const message = error instanceof Error ? error.message : String(error)
          failedToolCallSignatures.add(signature)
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
      const remainingBytes = Math.max(0, ACTIVE_TOOL_RESULT_CHAIN_MAX_BYTES - activeToolResultBytes)
      const content = remainingBytes < 512
        ? createOmittedToolResultForBudget(
            toolResult.call.function.name,
            toolResult.content,
            parseToolArguments(toolResult.call.function.arguments),
          )
        : compactToolResultForBudget(
            toolResult.call.function.name,
            toolResult.content,
            Math.min(TOOL_RESULT_LLM_HISTORY_MAX_BYTES, remainingBytes),
          )
      activeToolResultBytes += getToolResultByteLength(content)
      conversationMessages.push({
        role: "tool",
        tool_call_id: toolResult.call.id,
        content,
      })
    }

    if (signal?.aborted) {
      return { finishReason, autoContinued: false, incomplete: false }
    }

    onRoundComplete?.(round, HARD_TOOL_ROUND_LIMIT)
  }

  onToolCallLimitExceeded?.({
    calls: lastToolCalls,
    content: lastAssistantContent,
    round: HARD_TOOL_ROUND_LIMIT,
    hardLimit: HARD_TOOL_ROUND_LIMIT,
    reason: "hard_limit",
  })
  conversationMessages.push(createToolLimitFinalAnswerPrompt(HARD_TOOL_ROUND_LIMIT))

  let finalStreamError: Error | null = null
  let finalThinkingBlocks: ThinkingBlock[] = []
  let finalFinishReason: "stop" | "tool_calls" | "length" | null = null
  let finalContent = ""
  await streamChat(
    config,
    conversationMessages,
    {
      onToken: (token) => {
        finalContent += token
        onAssistantContent?.(token, HARD_TOOL_ROUND_LIMIT + 1)
      },
      onThinkingBlocks: (blocks) => {
        finalThinkingBlocks = blocks
        if (blocks.length > 0) {
          onAssistantThinkingBlocks?.(blocks, HARD_TOOL_ROUND_LIMIT + 1)
        }
      },
      onToolCallDelta: () => {},
      onToolCalls: () => {},
      onFinishReason: (reason) => {
        finalFinishReason = reason
      },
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
    return { finishReason: finalFinishReason, autoContinued: false, incomplete: false }
  }
  if (finalThinkingBlocks.length > 0) {
    onAssistantThinkingBlocks?.(finalThinkingBlocks, HARD_TOOL_ROUND_LIMIT + 1)
  }

  if (finalFinishReason !== "length") {
    return {
      finishReason: finalFinishReason ?? "stop",
      autoContinued: false,
      incomplete: false,
    }
  }

  conversationMessages.push({ role: "assistant", content: finalContent, thinkingBlocks: finalThinkingBlocks })
  conversationMessages.push(createOutputContinuationPrompt())
  onOutputContinuation?.(1)
  let continuationError: Error | null = null
  let continuationFinishReason: "stop" | "tool_calls" | "length" | null = null
  await streamChat(
    config,
    conversationMessages,
    {
      onToken: (token) => onAssistantContent?.(token, HARD_TOOL_ROUND_LIMIT + 1),
      onThinkingBlocks: (blocks) => {
        if (blocks.length > 0) {
          onAssistantThinkingBlocks?.(blocks, HARD_TOOL_ROUND_LIMIT + 1)
        }
      },
      onToolCallDelta: () => {},
      onToolCalls: () => {},
      onFinishReason: (reason) => {
        continuationFinishReason = reason
      },
      onDone: () => {},
      onError: (error) => {
        continuationError = error
      },
    },
    { signal, tools, toolChoice: "none" },
  )
  if (continuationError) {
    if (isContextBudgetExceeded(continuationError)) {
      return { finishReason: "length", autoContinued: true, incomplete: true }
    }
    throw continuationError
  }
  return {
    finishReason: continuationFinishReason ?? "stop",
    autoContinued: true,
    incomplete: continuationFinishReason === "length",
  }
}
