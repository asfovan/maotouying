import { createDirectory, deleteFile, listDirectory } from "@/commands/fs"
import { createAppError } from "@/lib/app-error"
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
import { inferToolOutcome, normalizeToolOutcome } from "@/lib/ai-tool-outcome"
import { normalizeDocumentCoverageSummaries } from "@/lib/document-coverage"
import type { LlmUsage } from "@/lib/llm-client"
import { normalizePath } from "@/lib/path-utils"
import { isProviderId } from "@/lib/zhenguo-models"
import {
  compactToolResultForBudget,
  TOOL_RESULT_PERSIST_MAX_BYTES,
} from "@/lib/tool-result-budget"

import type { ChatCompactionCheckpoint } from "@/stores/chat-store"

export interface PersistedChatData {
  conversations: Conversation[]
  messages: DisplayMessage[]
  activeConversationId: string | null
  compactionCheckpoints: Record<string, ChatCompactionCheckpoint>
  loadedConversationIds: string[]
}

const ANALYSIS_PAYLOAD_MAX_BYTES = 256 * 1024
const ANALYSIS_PAYLOAD_MESSAGE_TOTAL_MAX_BYTES = 384 * 1024

type ChatSnapshotRevision = "a" | "b"

interface ChatManifestV2 {
  schemaVersion: 2
  revision: ChatSnapshotRevision
  conversations: Conversation[]
}

interface ChatManifestV3 {
  schemaVersion: 3
  conversations: Conversation[]
  activeConversationId: string | null
}

interface ChatConversationFileV3 {
  schemaVersion: 3
  conversationId: string
  messages: DisplayMessage[]
  compactionCheckpoint?: ChatCompactionCheckpoint
}

export interface SaveChatHistoryOptions {
  activeConversationId?: string | null
  compactionCheckpoints?: Record<string, ChatCompactionCheckpoint>
  loadedConversationIds?: readonly string[]
  conversationIdsToWrite?: readonly string[]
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

function isChatManifestV3(value: unknown): value is ChatManifestV3 {
  const manifest = value as Partial<ChatManifestV3> | null
  return Boolean(
    manifest
    && manifest.schemaVersion === 3
    && Array.isArray(manifest.conversations)
    && (manifest.activeConversationId === null || typeof manifest.activeConversationId === "string"),
  )
}

function conversationFileName(conversationId: string): string {
  return `${encodeURIComponent(conversationId)}.json`
}

function conversationV3Path(casePath: string, conversationId: string): string {
  return `${casePath}/.zhenguo/chats/v3/${conversationFileName(conversationId)}`
}

async function pruneUnreferencedV3ConversationFiles(
  chatsDirectory: string,
  conversations: readonly Conversation[],
): Promise<void> {
  const referencedNames = new Set(
    conversations.map((conversation) => conversationFileName(conversation.id)),
  )
  try {
    const entries = await listDirectory(chatsDirectory)
    for (const entry of entries) {
      if (
        !entry.is_dir
        && entry.name.endsWith(".json")
        && !referencedNames.has(entry.name)
      ) {
        await deleteFile(entry.path).catch((error) => {
          console.warn(`Failed to remove unreferenced chat file ${entry.path}:`, error)
        })
      }
    }
  } catch (error) {
    console.warn(`Failed to inspect chat files for cleanup in ${chatsDirectory}:`, error)
  }
}

function resolveActiveConversationId(
  conversations: readonly Conversation[],
  requested?: string | null,
): string | null {
  if (requested && conversations.some((conversation) => conversation.id === requested)) {
    return requested
  }
  return [...conversations].sort((left, right) => right.updatedAt - left.updatedAt)[0]?.id ?? null
}

function normalizeReference(reference: MessageReference): MessageReference {
  return {
    ...reference,
    kind: reference.kind === "directory" ? "directory" : "file",
    path: normalizePath(reference.path),
  }
}

function normalizeToolCall(toolCall: ToolCallRecord): ToolCallRecord {
  const { refId: _ephemeralRefId, ...persistableToolCall } = toolCall
  return {
    ...persistableToolCall,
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
    outcome: normalizeToolOutcome(toolCall.outcome),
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
    ...(modelMeta.effortLevel === "low"
      || modelMeta.effortLevel === "high"
      || modelMeta.effortLevel === "xhigh"
      || modelMeta.effortLevel === "max"
      ? { effortLevel: modelMeta.effortLevel }
      : {}),
  }
}

function normalizeLlmUsage(usage?: LlmUsage): LlmUsage | undefined {
  if (!usage || typeof usage !== "object") return undefined
  const inputTokens = typeof usage.inputTokens === "number" && Number.isFinite(usage.inputTokens)
    ? Math.max(0, Math.floor(usage.inputTokens))
    : undefined
  const outputTokens = typeof usage.outputTokens === "number" && Number.isFinite(usage.outputTokens)
    ? Math.max(0, Math.floor(usage.outputTokens))
    : undefined
  return inputTokens === undefined && outputTokens === undefined
    ? undefined
    : { inputTokens, outputTokens }
}

function normalizeMessageParts(parts?: MessagePart[]): MessagePart[] | undefined {
  if (!Array.isArray(parts)) {
    return undefined
  }
  let remaining = ANALYSIS_PAYLOAD_MESSAGE_TOTAL_MAX_BYTES
  return parts.flatMap((part): MessagePart[] => {
    if (!part || typeof part !== "object") return []
    if (part.type === "tool") {
      return [{
        ...part,
        outcome: normalizeToolOutcome(part.outcome),
      }]
    }
    if (part.type === "document_coverage") {
      const coverage = normalizeDocumentCoverageSummaries(part.coverage)
      return coverage.length > 0 ? [{ ...part, coverage }] : []
    }
    if (part.type === "pkulaw_result") {
      return [{
        ...part,
        querySummary: part.querySummary.slice(0, 2_000),
        result: {
          total: typeof part.result.total === "number" && Number.isFinite(part.result.total)
            ? Math.max(0, Math.floor(part.result.total))
            : undefined,
          summary: part.result.summary?.slice(0, 4_000),
          rawFallback: part.result.rawFallback?.slice(0, 24_000),
          items: part.result.items.slice(0, 20).map((item) => ({
            id: item.id.slice(0, 512),
            title: item.title.slice(0, 2_000),
            subtitle: item.subtitle?.slice(0, 2_000),
            badges: item.badges?.slice(0, 8).map((badge) => badge.slice(0, 256)),
            metadata: item.metadata?.slice(0, 16).map(({ label, value }) => ({
              label: label.slice(0, 256),
              value: value.slice(0, 2_000),
            })),
            excerpt: item.excerpt?.slice(0, 8_000),
            content: item.content?.slice(0, 24_000),
            sourceUrl: item.sourceUrl?.slice(0, 4_000),
          })),
        },
      }]
    }
    if (part.type !== "analysis_result" || part.payload === undefined) {
      return [part]
    }
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(part.payload)).length
      if (bytes > ANALYSIS_PAYLOAD_MAX_BYTES || bytes > remaining) {
        const { payload: _payload, ...withoutPayload } = part
        return [withoutPayload]
      }
      remaining -= bytes
      return [part]
    } catch {
      const { payload: _payload, ...withoutPayload } = part
      return [withoutPayload]
    }
  })
}

/**
 * Conversations written before ToolOutcome existed still carry the tool result
 * string, so a partial task can be recovered rather than shown as a plain green
 * "completed". Results truncated for the persistence budget are left alone: the
 * truncation envelope has no `status`, and guessing from it would relabel a
 * finished task as unfinished.
 */
function backfillLegacyToolOutcomes(
  parts: MessagePart[] | undefined,
  toolCalls: ToolCallRecord[] | undefined,
): MessagePart[] | undefined {
  if (!parts?.length || !toolCalls?.length) return parts

  return parts.map((part) => {
    if (part.type !== "tool" || part.outcome) return part
    const record = toolCalls.find((toolCall) => toolCall.id === part.toolCallId)
    if (!record || typeof record.result !== "string") return part
    if (isTruncatedToolResult(record.result)) return part
    return { ...part, outcome: inferToolOutcome(part.name, record.arguments, record.result) }
  })
}

function isTruncatedToolResult(result: string): boolean {
  try {
    const parsed = JSON.parse(result) as { truncated?: unknown }
    return parsed !== null && typeof parsed === "object" && parsed.truncated === true
  } catch {
    return false
  }
}

function normalizeMessage(message: DisplayMessage): DisplayMessage {
  const toolCalls = message.toolCalls?.map(normalizeToolCall)
  return {
    ...message,
    displayContent: typeof message.displayContent === "string" ? message.displayContent : undefined,
    references: message.references?.map(normalizeReference),
    mentionedFiles: message.mentionedFiles?.map(normalizeReference),
    toolCalls,
    skillMeta: normalizeSkillMeta(message.skillMeta),
    parts: backfillLegacyToolOutcomes(normalizeMessageParts(message.parts), toolCalls),
    modelMeta: normalizeMessageModelMeta(message.modelMeta),
    usage: normalizeLlmUsage(message.usage),
  }
}

export async function saveChatHistory(
  casePath: string,
  conversations: Conversation[],
  messages: DisplayMessage[],
  options: SaveChatHistoryOptions = {},
): Promise<void> {
  const pp = normalizePath(casePath)
  const manifestPath = `${pp}/.zhenguo/conversations.json`
  const chatsDirectory = `${pp}/.zhenguo/chats/v3`
  await createDirectory(chatsDirectory)

  const byConversation = new Map<string, DisplayMessage[]>()
  for (const msg of messages) {
    const list = byConversation.get(msg.conversationId) ?? []
    list.push(msg)
    byConversation.set(msg.conversationId, list)
  }

  const loadedConversationIds = new Set(
    options.loadedConversationIds ?? conversations.map((conversation) => conversation.id),
  )
  const idsToWrite = new Set(
    options.conversationIdsToWrite ?? loadedConversationIds,
  )

  // Conversation files are committed first. The manifest is the transaction
  // boundary, so a crash can only leave harmless unreferenced/newer files.
  for (const conversation of conversations) {
    if (!loadedConversationIds.has(conversation.id) || !idsToWrite.has(conversation.id)) {
      continue
    }
    const file: ChatConversationFileV3 = {
      schemaVersion: 3,
      conversationId: conversation.id,
      messages: (byConversation.get(conversation.id) ?? []).map(normalizeMessage),
      ...(options.compactionCheckpoints?.[conversation.id]
        ? { compactionCheckpoint: options.compactionCheckpoints[conversation.id] }
        : {}),
    }
    await writeJsonFile(conversationV3Path(pp, conversation.id), file)
  }

  const nextManifest: ChatManifestV3 = {
    schemaVersion: 3,
    conversations,
    activeConversationId: resolveActiveConversationId(
      conversations,
      options.activeConversationId,
    ),
  }
  await writeJsonFile(manifestPath, nextManifest)
  await pruneUnreferencedV3ConversationFiles(chatsDirectory, conversations)
}

export async function loadChatConversation(
  casePath: string,
  conversationId: string,
): Promise<{ messages: DisplayMessage[]; checkpoint?: ChatCompactionCheckpoint }> {
  const pp = normalizePath(casePath)
  const path = conversationV3Path(pp, conversationId)
  const file = await readJsonFile<ChatConversationFileV3 | null>(path, null)
  if (file === null) {
    throw createAppError(
      "FILE_IO",
      `聊天快照不完整：缺少会话 ${conversationId} 的消息文件。`,
      { hint: "请停止继续编辑聊天，并从备份恢复或联系技术支持。" },
    )
  }
  if (
    file.schemaVersion !== 3
    || file.conversationId !== conversationId
    || !Array.isArray(file.messages)
  ) {
    throw createAppError("JSON_PARSE", `聊天消息文件结构无效：${path}`)
  }
  if (file.messages.some((message) => (
    !message
    || typeof message !== "object"
    || message.conversationId !== conversationId
  ))) {
    throw createAppError(
      "JSON_PARSE",
      `聊天消息文件包含不属于会话 ${conversationId} 的消息：${path}`,
    )
  }
  return {
    messages: file.messages.map(normalizeMessage),
    ...(file.compactionCheckpoint ? { checkpoint: file.compactionCheckpoint } : {}),
  }
}

export async function loadChatHistory(casePath: string): Promise<PersistedChatData> {
  const pp = normalizePath(casePath)
  const manifest = await readJsonFile<Conversation[] | ChatManifestV2 | ChatManifestV3 | null>(
    `${pp}/.zhenguo/conversations.json`,
    null,
  )
  if (manifest === null) {
    return {
      conversations: [],
      messages: [],
      activeConversationId: null,
      compactionCheckpoints: {},
      loadedConversationIds: [],
    }
  }

  if (isChatManifestV3(manifest)) {
    const activeConversationId = resolveActiveConversationId(
      manifest.conversations,
      manifest.activeConversationId,
    )
    if (!activeConversationId) {
      return {
        conversations: manifest.conversations,
        messages: [],
        activeConversationId: null,
        compactionCheckpoints: {},
        loadedConversationIds: [],
      }
    }
    const loaded = await loadChatConversation(pp, activeConversationId)
    return {
      conversations: manifest.conversations,
      messages: loaded.messages,
      activeConversationId,
      compactionCheckpoints: loaded.checkpoint
        ? { [activeConversationId]: loaded.checkpoint }
        : {},
      loadedConversationIds: [activeConversationId],
    }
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

  const activeConversationId = resolveActiveConversationId(conversations)
  try {
    await saveChatHistory(pp, conversations, allMessages, {
      activeConversationId,
      loadedConversationIds: conversations.map((conversation) => conversation.id),
    })
  } catch (error) {
    console.warn("Failed to migrate chat history to schema v3; legacy data remains intact:", error)
  }
  const activeMessages = activeConversationId
    ? allMessages.filter((message) => message.conversationId === activeConversationId)
    : []
  return {
    conversations,
    messages: activeMessages,
    activeConversationId,
    compactionCheckpoints: {},
    loadedConversationIds: activeConversationId ? [activeConversationId] : [],
  }
}
