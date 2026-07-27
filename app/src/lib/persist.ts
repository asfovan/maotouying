import { createDirectory, deleteFile } from "@/commands/fs"
import { createAppError, toAppError } from "@/lib/app-error"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import type {
  DisplayMessage,
  Conversation,
  MessageModelMeta,
  MessageReference,
  SkillExecutionMeta,
  ToolCallRecord,
} from "@/stores/chat-store"
import type { MessagePart } from "@/lib/message-parts"
import { normalizePath } from "@/lib/path-utils"
import { isProviderId } from "@/lib/zhenguo-models"
import {
  compactToolResultForBudget,
  TOOL_RESULT_PERSIST_MAX_BYTES,
} from "@/lib/tool-result-budget"

async function prepareSnapshotDir(casePath: string, revision: ChatSnapshotRevision): Promise<string> {
  const snapshotDir = `${casePath}/.zhenguo/chats/${revision}`
  try {
    await deleteFile(snapshotDir)
  } catch (error) {
    if (toAppError(error).code !== "FILE_NOT_FOUND") {
      throw error
    }
  }
  await createDirectory(snapshotDir)
  return snapshotDir
}

interface PersistedChatData {
  conversations: Conversation[]
  messages: DisplayMessage[]
}

const ANALYSIS_PAYLOAD_MAX_BYTES = 256 * 1024
const ANALYSIS_PAYLOAD_MESSAGE_TOTAL_MAX_BYTES = 384 * 1024

type ChatSnapshotRevision = "a" | "b"

interface ChatManifestV2 {
  schemaVersion: 2
  revision: ChatSnapshotRevision
  conversations: Conversation[]
}

function isChatManifestV2(value: unknown): value is ChatManifestV2 {
  const manifest = value as Partial<ChatManifestV2> | null
  return Boolean(
    manifest
    && manifest.schemaVersion === 2
    && (manifest.revision === "a" || manifest.revision === "b")
    && Array.isArray(manifest.conversations),
  )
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

  return {
    ...skillMeta,
    ...(typeof skillMeta.skillName === "string" ? { skillName: skillMeta.skillName } : {}),
    ...(typeof skillMeta.systemAddon === "string" ? { systemAddon: skillMeta.systemAddon } : {}),
  }
}

function normalizeMessageModelMeta(
  modelMeta?: MessageModelMeta,
): MessageModelMeta | undefined {
  if (
    !modelMeta
    || typeof modelMeta !== "object"
    || !isProviderId(modelMeta.providerId)
    || typeof modelMeta.modelId !== "string"
    || !modelMeta.modelId.trim()
  ) {
    return undefined
  }

  return {
    providerId: modelMeta.providerId,
    modelId: modelMeta.modelId.trim(),
    ...(modelMeta.effortLevel === "high"
      || modelMeta.effortLevel === "xhigh"
      || modelMeta.effortLevel === "max"
      ? { effortLevel: modelMeta.effortLevel }
      : {}),
  }
}

function normalizeMessageParts(parts?: MessagePart[]): MessagePart[] | undefined {
  if (!parts) {
    return undefined
  }
  let remaining = ANALYSIS_PAYLOAD_MESSAGE_TOTAL_MAX_BYTES
  return parts.map((part) => {
    if (part.type !== "analysis_result" || part.payload === undefined) {
      return part
    }
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(part.payload)).length
      if (bytes > ANALYSIS_PAYLOAD_MAX_BYTES || bytes > remaining) {
        const { payload: _payload, ...withoutPayload } = part
        return withoutPayload
      }
      remaining -= bytes
      return part
    } catch {
      const { payload: _payload, ...withoutPayload } = part
      return withoutPayload
    }
  })
}

function normalizeMessage(message: DisplayMessage): DisplayMessage {
  return {
    ...message,
    displayContent: typeof message.displayContent === "string" ? message.displayContent : undefined,
    references: message.references?.map(normalizeReference),
    mentionedFiles: message.mentionedFiles?.map(normalizeReference),
    toolCalls: message.toolCalls?.map(normalizeToolCall),
    skillMeta: normalizeSkillMeta(message.skillMeta),
    parts: normalizeMessageParts(message.parts),
    modelMeta: normalizeMessageModelMeta(message.modelMeta),
  }
}

export async function saveChatHistory(
  casePath: string,
  conversations: Conversation[],
  messages: DisplayMessage[]
): Promise<void> {
  const pp = normalizePath(casePath)
  const manifestPath = `${pp}/.zhenguo/conversations.json`
  const currentManifest = await readJsonFile<Conversation[] | ChatManifestV2 | null>(
    manifestPath,
    null,
  )
  const currentRevision = isChatManifestV2(currentManifest)
    ? currentManifest.revision
    : null
  const revision: ChatSnapshotRevision = currentRevision === "a" ? "b" : "a"
  const snapshotDir = await prepareSnapshotDir(pp, revision)

  const byConversation = new Map<string, DisplayMessage[]>()
  for (const msg of messages) {
    const list = byConversation.get(msg.conversationId) ?? []
    list.push(msg)
    byConversation.set(msg.conversationId, list)
  }

  for (const conversation of conversations) {
    const toSave = (byConversation.get(conversation.id) ?? [])
      .slice(-100)
      .map(normalizeMessage)
    await writeJsonFile(`${snapshotDir}/${conversation.id}.json`, toSave)
  }

  const nextManifest: ChatManifestV2 = {
    schemaVersion: 2,
    revision,
    conversations,
  }
  await writeJsonFile(manifestPath, nextManifest)
}

export async function loadChatHistory(casePath: string): Promise<PersistedChatData> {
  const pp = normalizePath(casePath)
  const manifest = await readJsonFile<Conversation[] | ChatManifestV2 | null>(
    `${pp}/.zhenguo/conversations.json`,
    null,
  )
  if (manifest === null) {
    return { conversations: [], messages: [] }
  }

  const isV2 = isChatManifestV2(manifest)
  const conversations = Array.isArray(manifest)
    ? manifest
    : isV2
      ? manifest.conversations
      : null
  if (!conversations) {
    throw createAppError("JSON_PARSE", "聊天清单结构无效，已停止加载以避免覆盖原数据。")
  }

  const allMessages: DisplayMessage[] = []
  for (const conversation of conversations) {
    const messagePath = isV2
      ? `${pp}/.zhenguo/chats/${manifest.revision}/${conversation.id}.json`
      : `${pp}/.zhenguo/chats/${conversation.id}.json`
    const messages = await readJsonFile<DisplayMessage[] | null>(messagePath, null)
    if (messages === null) {
      if (isV2) {
        throw createAppError(
          "FILE_IO",
          `聊天快照不完整：缺少会话 ${conversation.id} 的消息文件。`,
          { hint: "请从 conversations.json.bak 恢复上一份完整快照。" },
        )
      }
      continue
    }
    if (!Array.isArray(messages)) {
      throw createAppError("JSON_PARSE", `聊天消息文件结构无效：${messagePath}`)
    }
    allMessages.push(...messages.map(normalizeMessage))
  }

  return { conversations, messages: allMessages }
}
