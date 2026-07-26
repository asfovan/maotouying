import type { DisplayMessage } from "@/stores/chat-store"

type AssistantMessageMeta = Pick<
  DisplayMessage,
  "role" | "content" | "toolCalls" | "parts"
>

export function isFinalAssistantTextOutput(message: AssistantMessageMeta): boolean {
  if (message.role !== "assistant" || !message.content.trim()) {
    return false
  }

  if (message.toolCalls?.length) {
    return false
  }

  return message.parts?.every((part) => part.type === "text") ?? true
}
