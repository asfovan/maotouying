import type { LlmConfig } from "@/stores/app-store"
import {
  type ChatMessage,
  type LlmUsage,
  type ThinkingBlock,
  type ToolCallRequest,
  type ToolDefinition,
} from "@/lib/llm-client"
import { streamChatWithRetry } from "@/lib/llm-retry"
import { Semaphore } from "@/lib/concurrency"
import {
  budgetToolResultsForLlm,
  type ToolResultBudgetEntry,
} from "@/lib/tool-result-budget"
import {
  estimateChatRequestTokens,
  getEffectiveInputTokenBudget,
  LlmContextBudgetExceededError,
} from "@/lib/llm-context-budget"
import { compactConversationMessages } from "@/lib/chat-context-compaction"
import {
  normalizeToolExecutionResponse,
  getToolOutcomeFromError,
  type ToolExecutionResponse,
  type ToolOutcome,
} from "@/lib/ai-tool-outcome"
import type {
  ToolContinuationDecision,
  ToolContinuationPolicy,
} from "@/lib/ai-tool-continuation-policy"
import { isAccessDeniedError, toAppError } from "@/lib/app-error"

const DOOM_LOOP_THRESHOLD = 3
const TOOL_CONCURRENCY_PER_NAME = 4
export const TOOL_GLOBAL_CONCURRENCY = 6
export const SOFT_TOOL_ROUND_LIMIT = 30
/**
 * A runaway backstop, not a working limit. Context pressure is handled by
 * compacting mid-task, and repeated or failing calls are blocked separately, so
 * a legitimate investigation should finish long before it counts this high.
 */
export const HARD_TOOL_ROUND_LIMIT = 120
const SOFT_TOOL_TOKEN_BUDGET_RATIO = 0.5
const HARD_TOOL_TOKEN_BUDGET_RATIO = 0.8
const MAX_OUTPUT_CONTINUATIONS = 2
const signatureEncoder = new TextEncoder()

interface RunConversationParams {
  config: LlmConfig
  messages: ChatMessage[]
  tools: ToolDefinition[]
  initialToolChoice?: "auto" | "none" | "required"
  signal?: AbortSignal
  executeToolCall: (call: ToolCallRequest) => Promise<string | ToolExecutionResponse>
  onAssistantContent?: (token: string, round: number) => void
  onAssistantThinkingBlocks?: (blocks: ThinkingBlock[], round: number) => void
  onToolCallDelta?: (call: ToolCallRequest, round: number) => void
  onAssistantToolCalls?: (
    calls: ToolCallRequest[],
    content: string,
    thinkingBlocks: ThinkingBlock[],
    round: number,
    usage?: LlmUsage,
  ) => void
  onToolExecuting?: (call: ToolCallRequest, round: number, index: number, total: number) => void
  onToolResult?: (
    call: ToolCallRequest,
    result: string,
    round: number,
    outcome?: ToolOutcome,
  ) => void
  onToolError?: (
    call: ToolCallRequest,
    error: string,
    round: number,
    outcome?: ToolOutcome,
  ) => void
  continuationPolicy?: ToolContinuationPolicy
  onRoundComplete?: (round: number, hardLimit: number) => void
  /** Fired when history was summarised mid-task to keep gathering material. */
  onContextCompacted?: (round: number, tokensBefore: number, tokensAfter: number) => void
  onToolCallLimitExceeded?: (info: {
    calls: ToolCallRequest[]
    content: string
    round: number
    hardLimit: number
    reason: "hard_limit"
  }) => void
  onOutputContinuation?: (attempt: number) => void
  onNonFatalError?: (error: Error, round: number) => void
}

export interface RunConversationResult {
  finishReason: "stop" | "tool_calls" | "length" | null
  autoContinued: boolean
  incomplete: boolean
  usage?: LlmUsage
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

// Fired on context pressure, not on a round count: the point is to get the
// model batching its calls before the history has to be summarised.
function createSoftLimitPrompt(completedRounds: number): ChatMessage {
  return {
    role: "system",
    content: [
      `你已经执行了 ${completedRounds} 批工具调用，当前对话已占用约一半的上下文窗口。`,
      "请先检查尚未处理的文件或步骤；同一批尽量并行调用多个工具，不要一次只处理一个文件。",
      "如果已有信息足够，请立即产出最终结果；如果仍需工具，可以继续调用，无需输出任何续轮标记。",
    ].join("\n"),
  }
}

function createToolLimitFinalAnswerPrompt(completedRounds: number): ChatMessage {
  return {
    role: "system",
    content: [
      `已执行 ${completedRounds} 批工具调用并达到本次提问的上限，新的工具调用不会执行。`,
      "请立即基于已经取得的上下文和工具结果给出最终回答。",
      "如果信息不足，请说明已经完成的核查、缺少的信息，以及建议用户如何缩小任务；不要再调用工具或申请追加轮次。",
    ].join("\n"),
  }
}

function createPolicyFinalAnswerPrompt(instruction: string): ChatMessage {
  return {
    role: "system",
    content: instruction,
  }
}

function createBlockedToolFinalAnswerPrompt(): ChatMessage {
  return {
    role: "system",
    content: [
      "本轮新的工具调用均因重复、已知失败或安全策略被拦截，新的工具不会继续执行。",
      "请立即基于已经取得的工具结果给出最终回答；信息不足时准确说明限制和下一步，不得再次调用工具。",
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
  onContextCompacted,
  onToolCallLimitExceeded,
  onOutputContinuation,
  onNonFatalError,
  continuationPolicy,
}: RunConversationParams): Promise<RunConversationResult> {
  let conversationMessages = [...messages]
  const repeatedToolCalls = new Map<string, number>()
  const failedToolCallCounts = new Map<string, number>()
  const semaphoresByToolName = new Map<string, Semaphore>()
  const globalToolSemaphore = new Semaphore(TOOL_GLOBAL_CONCURRENCY)
  const effectiveInputTokens = getEffectiveInputTokenBudget(config)
  const activeToolResults: Array<ToolResultBudgetEntry & { messageIndex: number }> = []
  let softPromptInserted = false
  let stoppedAtRound = HARD_TOOL_ROUND_LIMIT
  let lastToolCalls: ToolCallRequest[] = []
  let lastAssistantContent = ""
  let continuationDecision: Extract<ToolContinuationDecision, { action: "finalize" }> | null = null
  let allCallsBlocked = false

  for (let round = 1; round <= HARD_TOOL_ROUND_LIMIT; round += 1) {
    let assistantContent = ""
    let thinkingBlocks: ThinkingBlock[] = []
    let toolCalls: ToolCallRequest[] = []
    let finishReason: "stop" | "tool_calls" | "length" | null = null
    let usage: LlmUsage | undefined
    let streamError: Error | null = null
    // The context limit bounds how large a single request may be, so it is
    // measured per request rather than summed across rounds.
    const requestTokens = () => estimateChatRequestTokens(
      conversationMessages,
      tools,
      config.selectedProvider,
    ).total
    let compressedThisRound = false

    // Crowding the window is a reason to make room, not a reason to give up.
    // Only an unshrinkable history ends the loop here.
    if (round > 1 && requestTokens() >= effectiveInputTokens * HARD_TOOL_TOKEN_BUDGET_RATIO) {
      const before = requestTokens()
      conversationMessages = await compactConversationMessages({
        config,
        messages: conversationMessages,
        tools,
        signal,
      })
      // Compaction rewrites the message array and invalidates every stored
      // message index. The compacted summary already represents those older
      // tool results, so only results added after this point remain budgetable.
      activeToolResults.length = 0
      compressedThisRound = true
      const after = requestTokens()
      if (after >= before || after >= effectiveInputTokens * HARD_TOOL_TOKEN_BUDGET_RATIO) {
        stoppedAtRound = round - 1
        break
      }
      onContextCompacted?.(round, before, after)
    }

    if (!softPromptInserted && requestTokens() >= effectiveInputTokens * SOFT_TOOL_TOKEN_BUDGET_RATIO) {
      conversationMessages.push(createSoftLimitPrompt(round - 1))
      softPromptInserted = true
    }
    while (true) {
      await streamChatWithRetry(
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
        onUsage: (nextUsage) => {
          usage = nextUsage
        },
        onNonFatalError: (error) => onNonFatalError?.(error, round),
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

      if (streamError && isContextBudgetExceeded(streamError) && !compressedThisRound) {
        conversationMessages = await compactConversationMessages({
          config,
          messages: conversationMessages,
          tools,
          signal,
        })
        activeToolResults.length = 0
        assistantContent = ""
        thinkingBlocks = []
        toolCalls = []
        finishReason = null
        usage = undefined
        streamError = null
        compressedThisRound = true
        continue
      }
      break
    }

    if (streamError) {
      throw streamError
    }
    if (signal?.aborted) {
      return { finishReason, autoContinued: false, incomplete: false, usage }
    }

    if (thinkingBlocks.length > 0) {
      onAssistantThinkingBlocks?.(thinkingBlocks, round)
    }

    if (toolCalls.length === 0) {
      onRoundComplete?.(round, HARD_TOOL_ROUND_LIMIT)
      if (finishReason !== "length") {
        return {
          finishReason: finishReason ?? "stop",
          autoContinued: false,
          incomplete: false,
          usage,
        }
      }

      conversationMessages.push({
        role: "assistant",
        content: assistantContent,
        thinkingBlocks,
      })
      let latestUsage = usage
      for (let attempt = 1; attempt <= MAX_OUTPUT_CONTINUATIONS; attempt += 1) {
        conversationMessages.push(createOutputContinuationPrompt())
        onOutputContinuation?.(attempt)
        let continuationContent = ""
        let continuationError: Error | null = null
        let continuationFinishReason: "stop" | "tool_calls" | "length" | null = null
        await streamChatWithRetry(
          config,
          conversationMessages,
          {
            onToken: (token) => {
              continuationContent += token
              onAssistantContent?.(token, round)
            },
            onThinkingBlocks: (blocks) => {
              if (blocks.length > 0) onAssistantThinkingBlocks?.(blocks, round)
            },
            onToolCallDelta: () => {},
            onToolCalls: () => {},
            onFinishReason: (reason) => { continuationFinishReason = reason },
            onUsage: (nextUsage) => { latestUsage = nextUsage },
            onNonFatalError: (error) => onNonFatalError?.(error, round),
            onDone: () => {},
            onError: (error) => { continuationError = error },
          },
          { signal },
        )
        if (continuationError) {
          if (isContextBudgetExceeded(continuationError)) {
            return { finishReason: "length", autoContinued: true, incomplete: true, usage: latestUsage }
          }
          throw continuationError
        }
        if (continuationFinishReason !== "length") {
          return {
            finishReason: continuationFinishReason ?? "stop",
            autoContinued: true,
            incomplete: false,
            usage: latestUsage,
          }
        }
        conversationMessages.push({ role: "assistant", content: continuationContent })
      }
      return { finishReason: "length", autoContinued: true, incomplete: true, usage: latestUsage }
    }

    lastToolCalls = toolCalls
    lastAssistantContent = assistantContent

    onAssistantToolCalls?.(toolCalls, assistantContent, thinkingBlocks, round, usage)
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
    continuationPolicy?.prepareRound?.(toolCalls)

    // Decay only what the model dropped this round. Decaying everything let a
    // call repeated once per round reset to 1 forever and never trip the guard,
    // while a genuine one-off retry still fades out after a couple of rounds.
    const signaturesThisRound = new Set(preparedToolCalls.map((prepared) => prepared.signature))
    for (const [signature, count] of repeatedToolCalls) {
      if (signaturesThisRound.has(signature)) continue
      const decayed = Math.floor(count / 2)
      if (decayed > 0) repeatedToolCalls.set(signature, decayed)
      else repeatedToolCalls.delete(signature)
    }

    const toolResults = await Promise.all(
      preparedToolCalls.map(async ({ call, signature, doomLoop }, index) => {
        if ((failedToolCallCounts.get(signature) ?? 0) >= 2) {
          const result = createRepeatedFailureResult()
          const response = normalizeToolExecutionResponse(
            result,
            call.function.name,
            parseToolArguments(call.function.arguments),
          )
          onToolResult?.(call, response.content, round, response.outcome)
          return {
            call,
            response,
            executed: false,
          }
        }
        if (doomLoop) {
          const result = createDoomLoopResult()
          const response = normalizeToolExecutionResponse(
            result,
            call.function.name,
            parseToolArguments(call.function.arguments),
          )
          onToolResult?.(call, response.content, round, response.outcome)
          return {
            call,
            response,
            executed: false,
          }
        }

        const policyResponse = continuationPolicy?.beforeExecute?.(call)
        if (policyResponse) {
          const response = normalizeToolExecutionResponse(
            policyResponse,
            call.function.name,
            parseToolArguments(call.function.arguments),
          )
          onToolResult?.(call, response.content, round, response.outcome)
          return {
            call,
            response,
            executed: false,
          }
        }

        const toolName = call.function.name
        const semaphore = semaphoresByToolName.get(toolName) ?? new Semaphore(TOOL_CONCURRENCY_PER_NAME)
        semaphoresByToolName.set(toolName, semaphore)
        await semaphore.acquire()

        try {
          await globalToolSemaphore.acquire()
          try {
            onToolExecuting?.(call, round, index + 1, toolCalls.length)
            const result = await executeToolCall(call)
            const response = normalizeToolExecutionResponse(
              result,
              call.function.name,
              parseToolArguments(call.function.arguments),
            )
            onToolResult?.(call, response.content, round, response.outcome)
            return {
              call,
              response,
              executed: true,
            }
          } catch (error) {
            const attachedOutcome = getToolOutcomeFromError(error)
            const appError = toAppError(error)
            // 只有未登录 / 工作流不可用才中断整轮对话。文件权限、北大法宝 403 等
            // 归在 PERMISSION_DENIED，要作为可恢复的工具错误回传给模型换个做法。
            if (isAccessDeniedError(error)) {
              if (attachedOutcome) {
                const message = error instanceof Error ? error.message : String(error)
                onToolError?.(call, message, round, attachedOutcome)
              }
              throw error
            }
            const message = error instanceof Error ? error.message : String(error)
            const outcome: ToolOutcome = attachedOutcome ?? {
              status: appError.code === "ABORTED" ? "cancelled" : "failed",
              recoveryAction: "none",
              failureKind: appError.code === "ABORTED" ? "cancelled" : "unknown",
              ...(typeof parseToolArguments(call.function.arguments)?.path === "string"
                ? { path: parseToolArguments(call.function.arguments)?.path as string }
                : {}),
              hint: appError.hint ?? appError.detail,
            }
            failedToolCallCounts.set(signature, (failedToolCallCounts.get(signature) ?? 0) + 1)
            onToolError?.(call, message, round, outcome)
            return {
              call,
              response: {
                content: JSON.stringify({ error: message }),
                outcome,
              },
              executed: true,
            }
          } finally {
            globalToolSemaphore.release()
          }
        } finally {
          semaphore.release()
        }
      }),
    )

    for (const toolResult of toolResults) {
      const messageIndex = conversationMessages.length
      activeToolResults.push({
        key: toolResult.call.id,
        toolName: toolResult.call.function.name,
        result: toolResult.response.content,
        argumentsValue: parseToolArguments(toolResult.call.function.arguments),
        messageIndex,
      })
      conversationMessages.push({
        role: "tool",
        tool_call_id: toolResult.call.id,
        content: "",
      })
    }
    const budgetedResults = budgetToolResultsForLlm(activeToolResults, effectiveInputTokens)
    for (const result of activeToolResults) {
      conversationMessages[result.messageIndex]!.content = budgetedResults.get(result.key) ?? ""
    }

    if (signal?.aborted) {
      return { finishReason, autoContinued: false, incomplete: false, usage }
    }

    onRoundComplete?.(round, HARD_TOOL_ROUND_LIMIT)

    const nextDecision = continuationPolicy?.afterRound?.(toolResults)
    if (nextDecision?.action === "finalize") {
      continuationDecision = nextDecision
      stoppedAtRound = round
      break
    }
    if (nextDecision?.action === "continue" && nextDecision.nextInstruction) {
      conversationMessages.push({ role: "system", content: nextDecision.nextInstruction })
    }

    // Every call this round was blocked as a repeat or a known failure, so the
    // model is re-issuing what it has already been refused. Waiting for it to
    // change course only burns rounds; ask for the answer instead.
    if (toolResults.length > 0 && toolResults.every((result) => !result.executed)) {
      allCallsBlocked = true
      stoppedAtRound = round
      break
    }
  }

  if (continuationDecision) {
    conversationMessages.push(createPolicyFinalAnswerPrompt(continuationDecision.finalInstruction))
  } else if (allCallsBlocked) {
    conversationMessages.push(createBlockedToolFinalAnswerPrompt())
  } else {
    onToolCallLimitExceeded?.({
      calls: lastToolCalls,
      content: lastAssistantContent,
      round: stoppedAtRound,
      hardLimit: HARD_TOOL_ROUND_LIMIT,
      reason: "hard_limit",
    })
    conversationMessages.push(createToolLimitFinalAnswerPrompt(stoppedAtRound))
  }
  const finalRound = continuationDecision || allCallsBlocked
    ? stoppedAtRound + 1
    : HARD_TOOL_ROUND_LIMIT + 1

  let finalStreamError: Error | null = null
  let finalThinkingBlocks: ThinkingBlock[] = []
  let finalFinishReason: "stop" | "tool_calls" | "length" | null = null
  let finalContent = ""
  let finalUsage: LlmUsage | undefined
  await streamChatWithRetry(
    config,
    conversationMessages,
    {
      onToken: (token) => {
        finalContent += token
        onAssistantContent?.(token, finalRound)
      },
      onThinkingBlocks: (blocks) => {
        finalThinkingBlocks = blocks
        if (blocks.length > 0) {
          onAssistantThinkingBlocks?.(blocks, finalRound)
        }
      },
      onToolCallDelta: () => {},
      onToolCalls: () => {},
      onFinishReason: (reason) => {
        finalFinishReason = reason
      },
      onUsage: (usage) => {
        finalUsage = usage
      },
      onNonFatalError: (error) => onNonFatalError?.(error, finalRound),
      onDone: () => {},
      onError: (error) => {
        finalStreamError = error
      },
    },
    {
      signal,
    },
  )

  if (finalStreamError) {
    throw finalStreamError
  }
  if (signal?.aborted) {
    return {
      finishReason: finalFinishReason,
      autoContinued: false,
      incomplete: false,
      usage: finalUsage,
    }
  }
  if (finalThinkingBlocks.length > 0) {
    onAssistantThinkingBlocks?.(finalThinkingBlocks, finalRound)
  }

  if (finalFinishReason !== "length") {
    return {
      finishReason: finalFinishReason ?? "stop",
      autoContinued: false,
      incomplete: false,
      usage: finalUsage,
    }
  }

  conversationMessages.push({ role: "assistant", content: finalContent, thinkingBlocks: finalThinkingBlocks })
  let latestUsage = finalUsage
  for (let attempt = 1; attempt <= MAX_OUTPUT_CONTINUATIONS; attempt += 1) {
    conversationMessages.push(createOutputContinuationPrompt())
    onOutputContinuation?.(attempt)
    let continuationContent = ""
    let continuationError: Error | null = null
    let continuationFinishReason: "stop" | "tool_calls" | "length" | null = null
    await streamChatWithRetry(
      config,
      conversationMessages,
      {
        onToken: (token) => {
          continuationContent += token
          onAssistantContent?.(token, finalRound)
        },
        onThinkingBlocks: (blocks) => {
          if (blocks.length > 0) onAssistantThinkingBlocks?.(blocks, finalRound)
        },
        onToolCallDelta: () => {},
        onToolCalls: () => {},
        onFinishReason: (reason) => { continuationFinishReason = reason },
        onUsage: (usage) => { latestUsage = usage },
        onNonFatalError: (error) => onNonFatalError?.(error, finalRound),
        onDone: () => {},
        onError: (error) => { continuationError = error },
      },
      { signal },
    )
    if (continuationError) {
      if (isContextBudgetExceeded(continuationError)) {
        return { finishReason: "length", autoContinued: true, incomplete: true, usage: latestUsage }
      }
      throw continuationError
    }
    if (continuationFinishReason !== "length") {
      return {
        finishReason: continuationFinishReason ?? "stop",
        autoContinued: true,
        incomplete: false,
        usage: latestUsage,
      }
    }
    conversationMessages.push({ role: "assistant", content: continuationContent })
  }
  return { finishReason: "length", autoContinued: true, incomplete: true, usage: latestUsage }
}
