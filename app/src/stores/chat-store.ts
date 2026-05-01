import { create } from "zustand"
import type { ChatMessage, ToolCallRequest } from "@/lib/llm-client"
import {
  compactToolResultForBudget,
  TOOL_RESULT_LLM_HISTORY_MAX_BYTES,
} from "@/lib/tool-result-budget"

export interface Conversation {
  id: string
  title: string
  createdAt: number
  updatedAt: number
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
  result?: string
  error?: string
  startedAt: number
  endedAt?: number
}

export interface SkillExecutionMeta {
  skillId: string
  defaultFilename: string
  defaultTarget: "drafts" | "notes"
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
  skillMeta?: SkillExecutionMeta
}

export interface AddMessageOptions {
  displayContent?: string
  mentionedFiles?: MessageReference[]
  references?: MessageReference[]
  toolCalls?: ToolCallRecord[]
  skillMeta?: SkillExecutionMeta
}

interface ChatState {
  conversations: Conversation[]
  activeConversationId: string | null
  messages: DisplayMessage[]
  isStreaming: boolean
  streamingConversationId: string | null
  streamingContent: string
  streamingStatusText: string
  ocrCachingFile: string | null
  maxHistoryMessages: number

  createConversation: () => string
  deleteConversation: (id: string) => void
  setActiveConversation: (id: string | null) => void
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
  setStreaming: (streaming: boolean, conversationId?: string | null) => void
  setStreamingStatusText: (status: string) => void
  clearStreamingStatusText: () => void
  setOcrCachingFile: (file: string | null) => void
  appendStreamToken: (token: string) => void
  clearStreamingContent: () => void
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

function generateConversationId(): string {
  return `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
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
    skillMeta: options?.skillMeta,
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  conversations: [],
  activeConversationId: null,
  messages: [],
  isStreaming: false,
  streamingConversationId: null,
  streamingContent: "",
  streamingStatusText: "",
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
    }))
    return id
  },

  deleteConversation: (id) =>
    set((state) => {
      const remaining = state.conversations.filter((conversation) => conversation.id !== id)
      const newActiveId =
        state.activeConversationId === id
          ? (remaining[0]?.id ?? null)
          : state.activeConversationId
      return {
        conversations: remaining,
        messages: state.messages.filter((message) => message.conversationId !== id),
        activeConversationId: newActiveId,
      }
    }),

  setActiveConversation: (id) => set({ activeConversationId: id }),

  renameConversation: (id, title) =>
    set((state) => ({
      conversations: state.conversations.map((conversation) =>
        conversation.id === id
          ? { ...conversation, title, updatedAt: Date.now() }
          : conversation,
        ),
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
      }
    })

    return newMessage.id
  },

  addMessage: (role, content, options) => {
    const { activeConversationId } = get()
    if (!activeConversationId) return null

    return get().addMessageToConversation(activeConversationId, role, content, options)
  },

  setMessages: (messages) => set({ messages }),

  setConversations: (conversations) => set({ conversations }),

  setStreaming: (isStreaming, conversationId = null) =>
    set({
      isStreaming,
      streamingConversationId: isStreaming ? conversationId : null,
      streamingStatusText: isStreaming ? get().streamingStatusText : "",
      ocrCachingFile: isStreaming ? get().ocrCachingFile : null,
    }),

  setStreamingStatusText: (streamingStatusText) => set({ streamingStatusText }),

  clearStreamingStatusText: () => set({ streamingStatusText: "" }),

  setOcrCachingFile: (ocrCachingFile) => set({ ocrCachingFile }),

  appendStreamToken: (token) =>
    set((state) => ({
      streamingContent: state.streamingContent + token,
    })),

  clearStreamingContent: () => set({ streamingContent: "" }),

  finalizeStream: (content, options, conversationId) =>
    set((state) => {
      const targetConversationId = conversationId ?? state.streamingConversationId ?? state.activeConversationId
      const { conversations } = state
      if (!targetConversationId) {
        return {
          isStreaming: false,
          streamingConversationId: null,
          streamingContent: "",
          streamingStatusText: "",
          ocrCachingFile: null,
        }
      }

      if (!content.trim()) {
        return {
          isStreaming: false,
          streamingConversationId: null,
          streamingContent: "",
          streamingStatusText: "",
          ocrCachingFile: null,
        }
      }

      const newMessage = createDisplayMessage(targetConversationId, "assistant", content, options)

      return {
        isStreaming: false,
        streamingConversationId: null,
        streamingContent: "",
        streamingStatusText: "",
        ocrCachingFile: null,
        messages: [...state.messages, newMessage],
        conversations: conversations.map((conversation) =>
          conversation.id === targetConversationId
            ? { ...conversation, updatedAt: Date.now() }
            : conversation,
        ),
      }
    }),

  updateMessageToolCall: (messageId, toolCallId, patch) =>
    set((state) => ({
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
    })),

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

          return {
            ...message,
            toolCalls: message.toolCalls.map((toolCall) =>
              toolCall.endedAt
                ? toolCall
                : {
                    ...toolCall,
                    error,
                    endedAt: Date.now(),
                  },
            ),
          }
        }),
      }
    }),

  clearMessages: () =>
    set((state) => ({
      messages: state.messages.filter(
        (message) => message.conversationId !== state.activeConversationId,
      ),
    })),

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
      }
    }),

  reset: () =>
    set({
      conversations: [],
      activeConversationId: null,
      messages: [],
      isStreaming: false,
      streamingConversationId: null,
      streamingContent: "",
      streamingStatusText: "",
      ocrCachingFile: null,
    }),

  getActiveMessages: () => {
    const { messages, activeConversationId } = get()
    if (!activeConversationId) return []
    return messages.filter((message) => message.conversationId === activeConversationId)
  },
}))

function toAssistantToolCalls(toolCalls?: ToolCallRecord[]): ToolCallRequest[] | undefined {
  if (!toolCalls?.length) {
    return undefined
  }

  return toolCalls.map((toolCall) => ({
    id: toolCall.id,
    type: "function",
    function: {
      name: toolCall.name,
      arguments: JSON.stringify(toolCall.arguments),
    },
  }))
}

export function chatMessagesToLLM(messages: DisplayMessage[]): ChatMessage[] {
  const llmMessages: ChatMessage[] = []

  for (const message of messages) {
    if (message.role === "assistant") {
      llmMessages.push({
        role: "assistant",
        content: message.content,
        tool_calls: toAssistantToolCalls(message.toolCalls),
      })

      for (const toolCall of message.toolCalls ?? []) {
        if (!toolCall.endedAt || (!toolCall.result && !toolCall.error)) {
          continue
        }

        llmMessages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: toolCall.error
            ? JSON.stringify({ error: toolCall.error })
            : compactToolResultForBudget(
                toolCall.name,
                toolCall.result ?? "",
                TOOL_RESULT_LLM_HISTORY_MAX_BYTES,
              ),
        })
      }

      continue
    }

    llmMessages.push({
      role: message.role,
      content: message.content,
    })
  }

  return llmMessages
}
