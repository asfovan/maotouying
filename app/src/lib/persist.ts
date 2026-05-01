import { writeFile, readFile, createDirectory } from "@/commands/fs"
import type {
  DisplayMessage,
  Conversation,
  MessageReference,
  SkillExecutionMeta,
  ToolCallRecord,
} from "@/stores/chat-store"
import { normalizePath } from "@/lib/path-utils"
import {
  compactToolResultForBudget,
  TOOL_RESULT_PERSIST_MAX_BYTES,
} from "@/lib/tool-result-budget"

async function ensureDir(casePath: string): Promise<void> {
  await createDirectory(`${casePath}/.zhenguo`).catch(() => {})
  await createDirectory(`${casePath}/.zhenguo/chats`).catch(() => {})
}

interface PersistedChatData {
  conversations: Conversation[]
  messages: DisplayMessage[]
}

function normalizeReference(reference: MessageReference): MessageReference {
  return {
    ...reference,
    kind: reference.kind === "directory" ? "directory" : "file",
    path: normalizePath(reference.path),
  }
}

function normalizeToolCall(toolCall: ToolCallRecord): ToolCallRecord {
  return {
    ...toolCall,
    arguments:
      toolCall.arguments && typeof toolCall.arguments === "object" && !Array.isArray(toolCall.arguments)
        ? toolCall.arguments
        : {},
    result:
      typeof toolCall.result === "string"
        ? compactToolResultForBudget(
            toolCall.name,
            toolCall.result,
            TOOL_RESULT_PERSIST_MAX_BYTES,
          )
        : undefined,
  }
}

function normalizeSkillMeta(skillMeta?: SkillExecutionMeta): SkillExecutionMeta | undefined {
  if (!skillMeta || typeof skillMeta !== "object") {
    return undefined
  }

  if (
    typeof skillMeta.skillId !== "string" ||
    typeof skillMeta.defaultFilename !== "string" ||
    (skillMeta.defaultTarget !== "drafts" && skillMeta.defaultTarget !== "notes")
  ) {
    return undefined
  }

  return skillMeta
}

function normalizeMessage(message: DisplayMessage): DisplayMessage {
  return {
    ...message,
    displayContent: typeof message.displayContent === "string" ? message.displayContent : undefined,
    references: message.references?.map(normalizeReference),
    mentionedFiles: message.mentionedFiles?.map(normalizeReference),
    toolCalls: message.toolCalls?.map(normalizeToolCall),
    skillMeta: normalizeSkillMeta(message.skillMeta),
  }
}

export async function saveChatHistory(
  casePath: string,
  conversations: Conversation[],
  messages: DisplayMessage[]
): Promise<void> {
  const pp = normalizePath(casePath)
  await ensureDir(pp)

  // Save conversation list
  await writeFile(
    `${pp}/.zhenguo/conversations.json`,
    JSON.stringify(conversations, null, 2)
  )

  // Save each conversation's messages separately
  const byConversation = new Map<string, DisplayMessage[]>()
  for (const msg of messages) {
    const list = byConversation.get(msg.conversationId) ?? []
    list.push(msg)
    byConversation.set(msg.conversationId, list)
  }

  for (const [convId, msgs] of byConversation) {
    // Keep last 100 messages per conversation
    const toSave = msgs.slice(-100).map(normalizeMessage)
    await writeFile(
      `${pp}/.zhenguo/chats/${convId}.json`,
      JSON.stringify(toSave, null, 2)
    )
  }
}

export async function loadChatHistory(casePath: string): Promise<PersistedChatData> {
  const pp = normalizePath(casePath)
  try {
    const convContent = await readFile(`${pp}/.zhenguo/conversations.json`)
    const conversations = JSON.parse(convContent) as Conversation[]

    const allMessages: DisplayMessage[] = []
    for (const conv of conversations) {
      try {
        const msgContent = await readFile(`${pp}/.zhenguo/chats/${conv.id}.json`)
        const msgs = JSON.parse(msgContent) as DisplayMessage[]
        allMessages.push(...msgs.map(normalizeMessage))
      } catch {
        // Ignore missing conversation files.
      }
    }

    return { conversations, messages: allMessages }
  } catch {
    return { conversations: [], messages: [] }
  }
}
