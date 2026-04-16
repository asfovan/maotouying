import { writeFile, readFile, createDirectory } from "@/commands/fs"
import type { DisplayMessage, Conversation } from "@/stores/chat-store"
import { normalizePath } from "@/lib/path-utils"

async function ensureDir(workspacePath: string): Promise<void> {
  await createDirectory(`${workspacePath}/.zhenguo`).catch(() => {})
  await createDirectory(`${workspacePath}/.zhenguo/chats`).catch(() => {})
}

interface PersistedChatData {
  conversations: Conversation[]
  messages: DisplayMessage[]
}

export async function saveChatHistory(
  workspacePath: string,
  conversations: Conversation[],
  messages: DisplayMessage[]
): Promise<void> {
  const pp = normalizePath(workspacePath)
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
    const toSave = msgs.slice(-100)
    await writeFile(
      `${pp}/.zhenguo/chats/${convId}.json`,
      JSON.stringify(toSave, null, 2)
    )
  }
}

export async function loadChatHistory(workspacePath: string): Promise<PersistedChatData> {
  const pp = normalizePath(workspacePath)
  try {
    const convContent = await readFile(`${pp}/.zhenguo/conversations.json`)
    const conversations = JSON.parse(convContent) as Conversation[]

    const allMessages: DisplayMessage[] = []
    for (const conv of conversations) {
      try {
        const msgContent = await readFile(`${pp}/.zhenguo/chats/${conv.id}.json`)
        const msgs = JSON.parse(msgContent) as DisplayMessage[]
        allMessages.push(...msgs)
      } catch {
        // Ignore missing conversation files.
      }
    }

    return { conversations, messages: allMessages }
  } catch {
    return { conversations: [], messages: [] }
  }
}
