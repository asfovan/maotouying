import type { LlmConfig } from "@/stores/app-store"
import {
  streamChat,
  type ChatMessage,
  type ThinkingBlock,
  type ToolCallRequest,
  type ToolDefinition,
} from "@/lib/llm-client"

const MAX_TOOL_ROUNDS = 5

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

  for (let round = 1; round <= MAX_TOOL_ROUNDS; round += 1) {
    let assistantContent = ""
    let thinkingBlocks: ThinkingBlock[] = []
    let toolCalls: ToolCallRequest[] = []
    let streamError: Error | null = null
    const finalRound = round === MAX_TOOL_ROUNDS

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
        ...(finalRound ? { toolChoice: "none" as const } : {}),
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

    if (toolCalls.length === 0) {
      onRoundComplete?.(round)
      return
    }

    if (finalRound) {
      onToolCallLimitExceeded?.(toolCalls, assistantContent)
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

    const toolResults = await Promise.all(
      toolCalls.map(async (call, index) => {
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
