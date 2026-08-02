import type { DisplayMessage } from "@/stores/chat-store"
import { formatPkulawResultMarkdown } from "@/lib/pkulaw-result"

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

type AssistantMessageSaveSource = Pick<
  DisplayMessage,
  "content" | "displayContent" | "parts"
>

export function formatAssistantMessageForSave(message: AssistantMessageSaveSource) {
  const visibleContent = (message.displayContent ?? message.content).trim()
  const hasPkulawResults = message.parts?.some((part) => part.type === "pkulaw_result") ?? false
  if (!hasPkulawResults) return visibleContent

  const sections: string[] = []
  const signatures = new Set<string>()
  const append = (value: string) => {
    const normalized = value.trim()
    if (!normalized || signatures.has(normalized)) return
    signatures.add(normalized)
    sections.push(normalized)
  }

  append(visibleContent)
  for (const part of message.parts ?? []) {
    if (part.type === "text") {
      append(part.text)
      continue
    }
    if (part.type === "pkulaw_result") {
      append(formatPkulawResultMarkdown({
        title: part.title,
        result: part.result,
        queryLabel: part.querySummary,
      }))
    }
  }

  return sections.join("\n\n---\n\n")
}
