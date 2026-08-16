import { create } from "zustand"
import type { ChatMessage, LlmUsage, ThinkingBlock, ToolCallRequest } from "@/lib/llm-client"
import type { MessagePart } from "@/lib/message-parts"
import type { ProviderId } from "@/lib/zhenguo-models"
import type { EffortLevel } from "@/stores/app-store"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import type {
  FolderSkillCoverageReport,
  FolderSkillExecutionPlan,
} from "@/lib/folder-skill-types"
import {
  budgetToolResultsForLlm,
} from "@/lib/tool-result-budget"
import { clearToolResultRefs } from "@/lib/tool-result-refs"
import type { ToolOutcome } from "@/lib/ai-tool-outcome"

/**
 * Cancellation changes the verdict, not the evidence: keep every field the tool
 * managed to report and only restate the status.
 */
function markOutcomeCancelled(outcome: ToolOutcome | undefined): ToolOutcome {
  return {
    ...outcome,
    status: "cancelled",
    recoveryAction: outcome?.recoveryAction ?? "none",
    failureKind: "cancelled",
  }
}

export interface Conversation {
  id: string
  title: string
  createdAt: number
  updatedAt: number
}

export interface ChatCompactionCheckpoint {
  schemaVersion: 1
  summary: string
  summarizedThroughMessageId: string
  summarizedThroughTimestamp: number
  sourceMessageCount: number
  createdAt: number
  updatedAt: number
  providerId: ProviderId
  modelId: string
  strategy: "model" | "deterministic"
}

export interface MessageGenerationMeta {
  contextCompacted?: boolean
  compactionFallback?: boolean
  estimatedInputTokensBefore?: number
  estimatedInputTokensAfter?: number
  autoContinued?: boolean
  incomplete?: boolean
  nonFatalError?: string
}

export interface MessageReference {
  title: string
  path: string
  kind: "file" | "directory"
}

export interface ToolCallRecord {
  id: string
  name: string
  arguments: Record<string, unknown>
  refId?: string
  result?: string
  error?: string
  outcome?: ToolOutcome
  startedAt: number
  endedAt?: number
}

export interface SkillExecutionMeta {
  skillId: string
  skillName?: string
  systemAddon?: string
  defaultFilename: string
  defaultTarget: "drafts" | "notes"
  folderPlan?: FolderSkillExecutionPlan
  folderCoverage?: FolderSkillCoverageReport
}

export interface MessageModelMeta {
  providerId: ProviderId
  modelId: string
  effortLevel?: EffortLevel
}

export interface DisplayMessage {
  id: string
  role: "user" | "assistant" | "system"
  content: string
  displayContent?: string
  timestamp: number
  conversationId: string
  references?: MessageReference[]
  mentionedFiles?: MessageReference[]
  toolCalls?: ToolCallRecord[]
  thinkingBlocks?: ThinkingBlock[]
  skillMeta?: SkillExecutionMeta
  parts?: MessagePart[]
  modelMeta?: MessageModelMeta
  generationMeta?: MessageGenerationMeta
  usage?: LlmUsage
}

export interface AddMessageOptions {
  displayContent?: string
  mentionedFiles?: MessageReference[]
  references?: MessageReference[]
  toolCalls?: ToolCallRecord[]
  thinkingBlocks?: ThinkingBlock[]
  skillMeta?: SkillExecutionMeta
  parts?: MessagePart[]
  modelMeta?: MessageModelMeta
  generationMeta?: MessageGenerationMeta
  usage?: LlmUsage
}

export interface StartNewConversationResult {
  conversationId: string
  created: boolean
}

export const NEW_CONVERSATION_DRAFT_KEY = "__new_conversation__"

interface ChatState {
  conversations: Conversation[]
  activeConversationId: string | null
  messages: DisplayMessage[]
  conversationDrafts: Record<string, string>
  compactionCheckpoints: Record<string, ChatCompactionCheckpoint>
  loadedConversationIds: string[]
  persistenceCasePath: string | null
  persistenceReady: boolean
  persistenceGeneration: number
  persistenceRevision: number
  persistedRevision: number
  conversationRevisions: Record<string, number>
  persistedConversationRevisions: Record<string, number>
  manifestRevision: number
  persistedManifestRevision: number
  isStreaming: boolean
  streamingConversationId: string | null
  streamingStartedAt: number | null
  streamingContent: string
  streamingThinkingBlocks: ThinkingBlock[]
  streamingStatusById: Record<string, string>
  streamingModelMeta: MessageModelMeta | null
  ocrCachingFile: string | null
  maxHistoryMessages: number

  createConversation: () => string
  startNewConversation: () => StartNewConversationResult
  deleteConversation: (id: string) => void
  setActiveConversation: (id: string | null) => void
  setConversationDraft: (conversationId: string | null, draft: string) => void
  hydrateConversationMessages: (
    conversationId: string,
    messages: DisplayMessage[],
    checkpoint?: ChatCompactionCheckpoint,
  ) => void
  setCompactionCheckpoint: (
    conversationId: string,
    checkpoint: ChatCompactionCheckpoint,
  ) => void
  renameConversation: (id: string, title: string) => void

  addMessageToConversation: (
    conversationId: string,
    role: DisplayMessage["role"],
    content: string,
    options?: AddMessageOptions,
  ) => string | null
  addMessage: (
    role: DisplayMessage["role"],
    content: string,
    options?: AddMessageOptions,
  ) => string | null
  setMessages: (messages: DisplayMessage[]) => void
  setConversations: (conversations: Conversation[]) => void
  hydrateCaseHistory: (
    casePath: string,
    conversations: Conversation[],
    messages: DisplayMessage[],
    activeConversationId?: string | null,
    compactionCheckpoints?: Record<string, ChatCompactionCheckpoint>,
    loadedConversationIds?: string[],
  ) => void
  markPersistenceSaved: (
    casePath: string,
    generation: number,
    revision: number,
    conversationRevisions?: Record<string, number>,
    manifestRevision?: number,
  ) => void
  setStreaming: (
    streaming: boolean,
    conversationId?: string | null,
    modelMeta?: MessageModelMeta | null,
  ) => void
  setStreamingStatus: (statusId: string, status: string) => void
  clearStreamingStatus: (statusId?: string) => void
  setOcrCachingFile: (file: string | null) => void
  appendStreamToken: (token: string) => void
  clearStreamingContent: () => void
  setStreamingThinkingBlocks: (blocks: ThinkingBlock[]) => void
  clearStreamingThinkingBlocks: () => void
  finalizeStream: (
    content: string,
    options?: AddMessageOptions,
    conversationId?: string | null,
  ) => void
  updateMessageToolCall: (
    messageId: string,
    toolCallId: string,
    patch: Partial<ToolCallRecord>,
  ) => void
  updateMessageParts: (
    messageId: string,
    updater: (parts: MessagePart[] | undefined) => MessagePart[],
  ) => void
  replaceAssistantMessageDisplayContent: (
    messageId: string,
    expectedContent: string,
    displayContent: string,
  ) => boolean
  failPendingToolCallsInConversation: (conversationId: string | null, error: string) => void
  clearMessages: () => void
  setMaxHistoryMessages: (n: number) => void
  removeLastAssistantMessage: () => void
  reset: () => void
  getActiveMessages: () => DisplayMessage[]
}

let messageCounter = 0
function nextId(): string {
  messageCounter += 1
  return String(messageCounter)
}

function syncMessageCounter(messages: DisplayMessage[]) {
  for (const message of messages) {
    if (!/^\d+$/.test(message.id)) continue

    const numericId = Number(message.id)
    if (Number.isSafeInteger(numericId)) {
      messageCounter = Math.max(messageCounter, numericId)
    }
  }
}

function generateConversationId(): string {
  return `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function bumpConversationRevision(
  revisions: Record<string, number>,
  conversationId: string,
): Record<string, number> {
  return {
    ...revisions,
    [conversationId]: (revisions[conversationId] ?? 0) + 1,
  }
}

function createDisplayMessage(
  conversationId: string,
  role: DisplayMessage["role"],
  content: string,
  options?: AddMessageOptions,
): DisplayMessage {
  return {
    id: nextId(),
    role,
    content,
    displayContent: options?.displayContent,
    timestamp: Date.now(),
    conversationId,
    references: options?.references,
    mentionedFiles: options?.mentionedFiles,
    toolCalls: options?.toolCalls,
    thinkingBlocks: options?.thinkingBlocks,
    skillMeta: options?.skillMeta,
    parts: options?.parts,
    modelMeta: options?.modelMeta,
    generationMeta: options?.generationMeta,
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  conversations: [],
  activeConversationId: null,
  messages: [],
  conversationDrafts: {},
  compactionCheckpoints: {},
  loadedConversationIds: [],
  persistenceCasePath: null,
  persistenceReady: false,
  persistenceGeneration: 0,
  persistenceRevision: 0,
  persistedRevision: 0,
  conversationRevisions: {},
  persistedConversationRevisions: {},
  manifestRevision: 0,
  persistedManifestRevision: 0,
  isStreaming: false,
  streamingConversationId: null,
  streamingStartedAt: null,
  streamingContent: "",
  streamingThinkingBlocks: [],
  streamingStatusById: {},
  streamingModelMeta: null,
  ocrCachingFile: null,
  maxHistoryMessages: 10,

  createConversation: () => {
    const id = generateConversationId()
    const now = Date.now()
    const newConversation: Conversation = {
      id,
      title: "新对话",
      createdAt: now,
      updatedAt: now,
    }
    set((state) => ({
      conversations: [newConversation, ...state.conversations],
      activeConversationId: id,
      loadedConversationIds: state.loadedConversationIds.includes(id)
        ? state.loadedConversationIds
        : [...state.loadedConversationIds, id],
      conversationRevisions: bumpConversationRevision(state.conversationRevisions, id),
      manifestRevision: state.manifestRevision + 1,
      persistenceRevision: state.persistenceRevision + 1,
    }))
    return id
  },

  startNewConversation: () => {
    const state = get()
    const conversationIdsWithMessages = new Set(
      state.messages.map((message) => message.conversationId),
    )
    const reusableConversation = state.conversations.find(
      (conversation) => state.loadedConversationIds.includes(conversation.id)
        && !conversationIdsWithMessages.has(conversation.id)
        && !state.conversationDrafts[conversation.id]?.trim(),
    )

    if (reusableConversation) {
      if (state.activeConversationId !== reusableConversation.id) {
        set((currentState) => ({
          activeConversationId: reusableConversation.id,
          manifestRevision: currentState.manifestRevision + 1,
          persistenceRevision: currentState.persistenceRevision + 1,
        }))
      }
      return {
        conversationId: reusableConversation.id,
        created: false,
      }
    }

    return {
      conversationId: get().createConversation(),
      created: true,
    }
  },

  deleteConversation: (id) => {
    clearToolResultRefs(id)
    useAnalysisResultStore.getState().removeConversation(id)
    set((state) => {
      const remaining = state.conversations.filter((conversation) => conversation.id !== id)
      const newActiveId =
        state.activeConversationId === id
          ? (remaining[0]?.id ?? null)
          : state.activeConversationId
      return {
        conversations: remaining,
        messages: state.messages.filter((message) => message.conversationId !== id),
        conversationDrafts: Object.fromEntries(
          Object.entries(state.conversationDrafts).filter(([conversationId]) => conversationId !== id),
        ),
        compactionCheckpoints: Object.fromEntries(
          Object.entries(state.compactionCheckpoints).filter(([conversationId]) => conversationId !== id),
        ),
        loadedConversationIds: state.loadedConversationIds.filter((conversationId) => conversationId !== id),
        conversationRevisions: Object.fromEntries(
          Object.entries(state.conversationRevisions).filter(([conversationId]) => conversationId !== id),
        ),
        persistedConversationRevisions: Object.fromEntries(
          Object.entries(state.persistedConversationRevisions).filter(([conversationId]) => conversationId !== id),
        ),
        activeConversationId: newActiveId,
        manifestRevision: state.manifestRevision + 1,
        persistenceRevision: state.persistenceRevision + 1,
      }
    })
  },

  setActiveConversation: (id) => set((state) => state.activeConversationId === id
    ? state
    : {
        activeConversationId: id,
        manifestRevision: state.manifestRevision + 1,
        persistenceRevision: state.persistenceRevision + 1,
      }),

  setConversationDraft: (conversationId, draft) => set((state) => {
    const draftKey = conversationId ?? NEW_CONVERSATION_DRAFT_KEY
    const currentDraft = state.conversationDrafts[draftKey] ?? ""
    if (currentDraft === draft) {
      return state
    }
    if (!draft) {
      return {
        conversationDrafts: Object.fromEntries(
          Object.entries(state.conversationDrafts)
            .filter(([draftConversationId]) => draftConversationId !== draftKey),
        ),
      }
    }
    return {
      conversationDrafts: {
        ...state.conversationDrafts,
        [draftKey]: draft,
      },
    }
  }),

  hydrateConversationMessages: (conversationId, messages, checkpoint) => {
    syncMessageCounter(messages)
    set((state) => ({
      messages: [
        ...state.messages.filter((message) => message.conversationId !== conversationId),
        ...messages,
      ],
      loadedConversationIds: state.loadedConversationIds.includes(conversationId)
        ? state.loadedConversationIds
        : [...state.loadedConversationIds, conversationId],
      compactionCheckpoints: checkpoint
        ? { ...state.compactionCheckpoints, [conversationId]: checkpoint }
        : state.compactionCheckpoints,
      conversationRevisions: state.conversationRevisions[conversationId] === undefined
        ? { ...state.conversationRevisions, [conversationId]: 0 }
        : state.conversationRevisions,
      persistedConversationRevisions: state.persistedConversationRevisions[conversationId] === undefined
        ? { ...state.persistedConversationRevisions, [conversationId]: 0 }
        : state.persistedConversationRevisions,
    }))
  },

  setCompactionCheckpoint: (conversationId, checkpoint) =>
    set((state) => ({
      compactionCheckpoints: {
        ...state.compactionCheckpoints,
        [conversationId]: checkpoint,
      },
      conversationRevisions: bumpConversationRevision(
        state.conversationRevisions,
        conversationId,
      ),
      persistenceRevision: state.persistenceRevision + 1,
    })),

  renameConversation: (id, title) =>
    set((state) => ({
      conversations: state.conversations.map((conversation) =>
        conversation.id === id
          ? { ...conversation, title, updatedAt: Date.now() }
          : conversation,
      ),
      manifestRevision: state.manifestRevision + 1,
      persistenceRevision: state.persistenceRevision + 1,
    })),

  addMessageToConversation: (conversationId, role, content, options) => {
    const targetConversation = get().conversations.find((conversation) => conversation.id === conversationId)
    if (!targetConversation) {
      return null
    }

    const newMessage = createDisplayMessage(conversationId, role, content, options)

    set((state) => {
      const convMessages = state.messages.filter(
        (message) => message.conversationId === conversationId && message.role === "user",
      )
      const updatedConversations =
        role === "user" &&
        convMessages.length === 0 &&
        targetConversation.title === "新对话"
          ? state.conversations.map((conversation) =>
              conversation.id === conversationId
                ? {
                    ...conversation,
                    title: content.slice(0, 50),
                    updatedAt: Date.now(),
                  }
                : conversation,
            )
          : state.conversations.map((conversation) =>
              conversation.id === conversationId
                ? { ...conversation, updatedAt: Date.now() }
                : conversation,
            )

      return {
        messages: [...state.messages, newMessage],
        conversations: updatedConversations,
        conversationRevisions: bumpConversationRevision(
          state.conversationRevisions,
          conversationId,
        ),
        manifestRevision: state.manifestRevision + 1,
        persistenceRevision: state.persistenceRevision + 1,
      }
    })

    return newMessage.id
  },

  addMessage: (role, content, options) => {
    const { activeConversationId } = get()
    if (!activeConversationId) return null

    return get().addMessageToConversation(activeConversationId, role, content, options)
  },

  setMessages: (messages) => {
    syncMessageCounter(messages)
    set((state) => {
      let conversationRevisions = state.conversationRevisions
      for (const conversationId of new Set(messages.map((message) => message.conversationId))) {
        conversationRevisions = bumpConversationRevision(conversationRevisions, conversationId)
      }
      return {
        messages,
        conversationRevisions,
        persistenceRevision: state.persistenceRevision + 1,
      }
    })
  },

  setConversations: (conversations) => set((state) => ({
    conversations,
    manifestRevision: state.manifestRevision + 1,
    persistenceRevision: state.persistenceRevision + 1,
  })),

  hydrateCaseHistory: (
    casePath,
    conversations,
    messages,
    activeConversationId = null,
    compactionCheckpoints = {},
    loadedConversationIds = [],
  ) => {
    syncMessageCounter(messages)
    const resolvedActiveConversationId = activeConversationId
      && conversations.some((conversation) => conversation.id === activeConversationId)
      ? activeConversationId
      : [...conversations].sort((left, right) => right.updatedAt - left.updatedAt)[0]?.id ?? null

    set((state) => ({
      conversations,
      activeConversationId: resolvedActiveConversationId,
      messages,
      conversationDrafts: {},
      compactionCheckpoints,
      loadedConversationIds,
      persistenceCasePath: casePath,
      persistenceReady: true,
      persistenceGeneration: state.persistenceGeneration + 1,
      persistenceRevision: 0,
      persistedRevision: 0,
      conversationRevisions: Object.fromEntries(
        loadedConversationIds.map((conversationId) => [conversationId, 0]),
      ),
      persistedConversationRevisions: Object.fromEntries(
        loadedConversationIds.map((conversationId) => [conversationId, 0]),
      ),
      manifestRevision: 0,
      persistedManifestRevision: 0,
      isStreaming: false,
      streamingConversationId: null,
      streamingStartedAt: null,
      streamingContent: "",
      streamingThinkingBlocks: [],
      streamingStatusById: {},
      streamingModelMeta: null,
      ocrCachingFile: null,
    }))
  },

  markPersistenceSaved: (
    casePath,
    generation,
    revision,
    savedConversationRevisions = {},
    savedManifestRevision = 0,
  ) =>
    set((state) => {
      if (
        !state.persistenceReady
        || state.persistenceCasePath !== casePath
        || state.persistenceGeneration !== generation
        || revision > state.persistenceRevision
        || revision <= state.persistedRevision
      ) {
        return state
      }

      const persistedConversationRevisions = { ...state.persistedConversationRevisions }
      for (const [conversationId, savedRevision] of Object.entries(savedConversationRevisions)) {
        if (
          savedRevision <= (state.conversationRevisions[conversationId] ?? 0)
          && savedRevision > (persistedConversationRevisions[conversationId] ?? 0)
        ) {
          persistedConversationRevisions[conversationId] = savedRevision
        }
      }
      return {
        persistedRevision: revision,
        persistedConversationRevisions,
        persistedManifestRevision: Math.max(
          state.persistedManifestRevision,
          Math.min(savedManifestRevision, state.manifestRevision),
        ),
      }
    }),

  setStreaming: (isStreaming, conversationId = null, modelMeta = null) =>
    set({
      isStreaming,
      streamingConversationId: isStreaming ? conversationId : null,
      streamingStartedAt: isStreaming ? Date.now() : null,
      streamingStatusById: isStreaming ? get().streamingStatusById : {},
      streamingThinkingBlocks: isStreaming ? get().streamingThinkingBlocks : [],
      streamingModelMeta: isStreaming ? modelMeta : null,
      ocrCachingFile: isStreaming ? get().ocrCachingFile : null,
    }),

  setStreamingStatus: (statusId, status) => set((state) => ({
    streamingStatusById: {
      ...state.streamingStatusById,
      [statusId]: status,
    },
  })),

  clearStreamingStatus: (statusId) => set((state) => {
    if (!statusId) return { streamingStatusById: {} }
    const { [statusId]: _removed, ...streamingStatusById } = state.streamingStatusById
    return { streamingStatusById }
  }),

  setOcrCachingFile: (ocrCachingFile) => set({ ocrCachingFile }),

  appendStreamToken: (token) =>
    set((state) => ({
      streamingContent: state.streamingContent + token,
    })),

  clearStreamingContent: () => set({ streamingContent: "" }),

  setStreamingThinkingBlocks: (streamingThinkingBlocks) => set({ streamingThinkingBlocks }),

  clearStreamingThinkingBlocks: () => set({ streamingThinkingBlocks: [] }),

  finalizeStream: (content, options, conversationId) =>
    set((state) => {
      const targetConversationId = conversationId ?? state.streamingConversationId ?? state.activeConversationId
      const { conversations } = state
      if (
        !targetConversationId
        || !conversations.some((conversation) => conversation.id === targetConversationId)
      ) {
        return {
          isStreaming: false,
          streamingConversationId: null,
          streamingStartedAt: null,
          streamingContent: "",
          streamingThinkingBlocks: [],
          streamingStatusById: {},
          streamingModelMeta: null,
          ocrCachingFile: null,
        }
      }

      // Empty text used to discard the message outright, which also discarded
      // any application-owned parts riding along — the coverage card of a run
      // the user stopped before the model had written a word.
      if (!content.trim() && !(options?.parts?.length)) {
        return {
          isStreaming: false,
          streamingConversationId: null,
          streamingStartedAt: null,
          streamingContent: "",
          streamingThinkingBlocks: [],
          streamingStatusById: {},
          streamingModelMeta: null,
          ocrCachingFile: null,
        }
      }

      const newMessage = createDisplayMessage(targetConversationId, "assistant", content, {
        ...options,
        modelMeta: options?.modelMeta ?? state.streamingModelMeta ?? undefined,
      })

      return {
        isStreaming: false,
        streamingConversationId: null,
        streamingStartedAt: null,
        streamingContent: "",
        streamingThinkingBlocks: [],
        streamingStatusById: {},
        streamingModelMeta: null,
        ocrCachingFile: null,
        messages: [...state.messages, newMessage],
        conversations: conversations.map((conversation) =>
          conversation.id === targetConversationId
            ? { ...conversation, updatedAt: Date.now() }
            : conversation,
        ),
        conversationRevisions: bumpConversationRevision(
          state.conversationRevisions,
          targetConversationId,
        ),
        manifestRevision: state.manifestRevision + 1,
        persistenceRevision: state.persistenceRevision + 1,
      }
    }),

  updateMessageToolCall: (messageId, toolCallId, patch) =>
    set((state) => {
      const conversationId = state.messages.find((message) => message.id === messageId)?.conversationId
      return {
        messages: state.messages.map((message) => {
          if (message.id !== messageId || !message.toolCalls?.length) {
            return message
          }

          return {
            ...message,
            toolCalls: message.toolCalls.map((toolCall) =>
              toolCall.id === toolCallId
                ? { ...toolCall, ...patch }
                : toolCall,
            ),
          }
        }),
        ...(conversationId
          ? {
              conversationRevisions: bumpConversationRevision(
                state.conversationRevisions,
                conversationId,
              ),
            }
          : {}),
        persistenceRevision: state.persistenceRevision + 1,
      }
    }),

  updateMessageParts: (messageId, updater) =>
    set((state) => {
      const conversationId = state.messages.find((message) => message.id === messageId)?.conversationId
      return {
        messages: state.messages.map((message) =>
          message.id === messageId
            ? {
                ...message,
                parts: updater(message.parts),
              }
            : message,
        ),
        ...(conversationId
          ? {
              conversationRevisions: bumpConversationRevision(
                state.conversationRevisions,
                conversationId,
              ),
            }
          : {}),
        persistenceRevision: state.persistenceRevision + 1,
      }
    }),

  replaceAssistantMessageDisplayContent: (messageId, expectedContent, displayContent) => {
    let replaced = false
    set((state) => {
      const target = state.messages.find((message) => message.id === messageId)
      if (
        !target
        || target.role !== "assistant"
        || (target.displayContent ?? target.content) !== expectedContent
      ) {
        return state
      }
      replaced = true
      return {
        messages: state.messages.map((message) => {
          if (message.id !== messageId) return message
          const allTextParts = message.parts?.every((part) => part.type === "text")
          return {
            ...message,
            displayContent,
            parts: allTextParts ? [{ type: "text", text: displayContent }] : message.parts,
          }
        }),
        conversationRevisions: bumpConversationRevision(
          state.conversationRevisions,
          target.conversationId,
        ),
        persistenceRevision: state.persistenceRevision + 1,
      }
    })
    return replaced
  },

  /**
   * Mark a tool as cancelled without erasing what it already reported. The tool
   * publishes its page coverage, OCR cache stats and resume progress on the way
   * out; replacing that with a bare three-field outcome made every stopped run
   * look like it had produced nothing.
   */
  failPendingToolCallsInConversation: (conversationId, error) =>
    set((state) => {
      if (!conversationId) {
        return state
      }

      return {
        messages: state.messages.map((message) => {
          if (
            message.conversationId !== conversationId ||
            !message.toolCalls?.some((toolCall) => !toolCall.endedAt)
          ) {
            return message
          }

          const pendingToolCallIds = new Set(
            message.toolCalls
              .filter((toolCall) => !toolCall.endedAt)
              .map((toolCall) => toolCall.id),
          )

          return {
            ...message,
            toolCalls: message.toolCalls.map((toolCall) =>
              toolCall.endedAt
                ? toolCall
                : {
                    ...toolCall,
                    error,
                    ...(/aborted|操作已取消|已停止生成/i.test(error)
                      ? { outcome: markOutcomeCancelled(toolCall.outcome) }
                      : {}),
                    endedAt: Date.now(),
                  },
            ),
            parts: message.parts?.map((part) => {
              if (part.type === "tool" && pendingToolCallIds.has(part.toolCallId)) {
                const cancelled = /aborted|操作已取消|已停止生成/i.test(error)
                return {
                  ...part,
                  status: "error" as const,
                  ...(cancelled ? { outcome: markOutcomeCancelled(part.outcome) } : {}),
                }
              }
              if (part.type === "task_progress" && pendingToolCallIds.has(part.taskId)) {
                return {
                  ...part,
                  status: /aborted|操作已取消|已停止生成/i.test(error)
                    ? "cancelled" as const
                    : "error" as const,
                }
              }
              return part
            }),
          }
        }),
        conversationRevisions: bumpConversationRevision(
          state.conversationRevisions,
          conversationId,
        ),
        persistenceRevision: state.persistenceRevision + 1,
      }
    }),

  clearMessages: () => {
    const activeConversationId = get().activeConversationId
    if (activeConversationId) {
      useAnalysisResultStore.getState().removeConversation(activeConversationId)
    }
    set((state) => ({
      messages: state.messages.filter(
        (message) => message.conversationId !== state.activeConversationId,
      ),
      compactionCheckpoints: activeConversationId
        ? Object.fromEntries(
            Object.entries(state.compactionCheckpoints)
              .filter(([conversationId]) => conversationId !== activeConversationId),
          )
        : state.compactionCheckpoints,
      ...(activeConversationId
        ? { conversationRevisions: bumpConversationRevision(state.conversationRevisions, activeConversationId) }
        : {}),
      persistenceRevision: state.persistenceRevision + 1,
    }))
  },

  setMaxHistoryMessages: (maxHistoryMessages) => set({ maxHistoryMessages }),

  removeLastAssistantMessage: () =>
    set((state) => {
      const activeConversationId = state.activeConversationId
      if (!activeConversationId) return state

      const activeMessages = state.messages.filter(
        (message) => message.conversationId === activeConversationId,
      )
      const lastUserIndex = activeMessages.map((message) => message.role).lastIndexOf("user")
      if (lastUserIndex === -1) return state

      const trailingMessages = activeMessages.slice(lastUserIndex + 1)
      const trailingAssistantIds = trailingMessages
        .filter((message) => message.role === "assistant")
        .map((message) => message.id)

      if (trailingAssistantIds.length === 0) {
        return state
      }

      return {
        messages: state.messages.filter((message) => !trailingAssistantIds.includes(message.id)),
        conversationRevisions: bumpConversationRevision(
          state.conversationRevisions,
          activeConversationId,
        ),
        persistenceRevision: state.persistenceRevision + 1,
      }
    }),

  reset: () => {
    clearToolResultRefs()
    set((state) => ({
      conversations: [],
      activeConversationId: null,
      messages: [],
      conversationDrafts: {},
      compactionCheckpoints: {},
      loadedConversationIds: [],
      persistenceCasePath: null,
      persistenceReady: false,
      persistenceGeneration: state.persistenceGeneration + 1,
      persistenceRevision: 0,
      persistedRevision: 0,
      conversationRevisions: {},
      persistedConversationRevisions: {},
      manifestRevision: 0,
      persistedManifestRevision: 0,
      isStreaming: false,
      streamingConversationId: null,
      streamingStartedAt: null,
      streamingContent: "",
      streamingThinkingBlocks: [],
      streamingStatusById: {},
      streamingModelMeta: null,
      ocrCachingFile: null,
    }))
  },

  getActiveMessages: () => {
    const { messages, activeConversationId } = get()
    if (!activeConversationId) return []
    return messages.filter((message) => message.conversationId === activeConversationId)
  },
}))

function hasCompletedToolResult(toolCall: ToolCallRecord): boolean {
  return Boolean(toolCall.endedAt && (toolCall.result || toolCall.error))
}

function toAssistantToolCalls(toolCalls?: ToolCallRecord[]): ToolCallRequest[] | undefined {
  const completedToolCalls = toolCalls?.filter(hasCompletedToolResult) ?? []
  if (!completedToolCalls.length) {
    return undefined
  }

  return completedToolCalls.map((toolCall) => ({
    id: toolCall.id,
    type: "function",
    function: {
      name: toolCall.name,
      arguments: JSON.stringify(toolCall.arguments),
    },
  }))
}

function getToolResultKey(messageId: string, toolCallId: string): string {
  return `${messageId}:${toolCallId}`
}

function getToolResultContentByKey(
  messages: DisplayMessage[],
  effectiveInputTokens: number,
): Map<string, string> {
  const entries = []

  for (const message of messages) {
    if (message.role !== "assistant") {
      continue
    }

    for (const toolCall of message.toolCalls ?? []) {
      if (!hasCompletedToolResult(toolCall)) {
        continue
      }

      entries.push({
        key: getToolResultKey(message.id, toolCall.id),
        toolName: toolCall.name,
        result: toolCall.result,
        error: toolCall.error,
        argumentsValue: toolCall.arguments,
        refId: toolCall.refId,
      })
    }
  }
  return budgetToolResultsForLlm(entries, effectiveInputTokens)
}

export function chatMessagesToLLM(
  messages: DisplayMessage[],
  effectiveInputTokens: number,
  options: { includeDisplaySystemMessages?: boolean } = {},
): ChatMessage[] {
  // Display-only system notices are excluded by default; compaction opts in and
  // wraps them as user-visible history so they cannot regain system privileges.
  const llmMessages: ChatMessage[] = []
  const toolResultContentByKey = getToolResultContentByKey(messages, effectiveInputTokens)

  for (const message of messages) {
    if (message.role === "assistant") {
      const toolCalls = toAssistantToolCalls(message.toolCalls)
      if (!message.content.trim() && !toolCalls?.length) {
        continue
      }

      llmMessages.push({
        role: "assistant",
        content: message.content,
        tool_calls: toolCalls,
        thinkingBlocks: message.thinkingBlocks,
        usage: message.usage,
      })

      for (const toolCall of message.toolCalls ?? []) {
        if (!hasCompletedToolResult(toolCall)) {
          continue
        }

        llmMessages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: toolResultContentByKey.get(getToolResultKey(message.id, toolCall.id)) ?? "",
        })
      }

      continue
    }

    if (message.role === "user") {
      llmMessages.push({
        role: "user",
        content: message.content,
      })
      continue
    }

    if (message.role === "system" && options.includeDisplaySystemMessages) {
      llmMessages.push({
        role: "user",
        content: `<display_system_message>\n${message.content}\n</display_system_message>`,
      })
    }
  }
  return llmMessages
}
