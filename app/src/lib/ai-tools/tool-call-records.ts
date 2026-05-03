import type { ToolCallRequest } from "@/lib/llm-client"
import type { ToolCallRecord } from "@/stores/chat-store"
import { safeParseToolArguments } from "@/lib/ai-tools/shared/common"

export function createToolCallRecords(calls: ToolCallRequest[]): ToolCallRecord[] {
  return calls.map((call) => {
    const argumentsObject = safeParseToolArguments(call.function.arguments)

    return {
      id: call.id,
      name: call.function.name,
      arguments: argumentsObject,
      startedAt: Date.now(),
    }
  })
}
