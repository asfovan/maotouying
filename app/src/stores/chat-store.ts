import { create } from "zustand"
import type { ChatMessage, ToolCallRequest } from "@/lib/llm-client"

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

export interface DisplayMessage {
  id: string
  role: "user" | "assistant" | "system"
  content: string
  timestamp: number
  conversationId: string
  references?: MessageReference[]
  mentionedFiles?: MessageReference[]
  toolCalls?: ToolCallRecord[]
}

interface AddMessageOptions {
  mentionedFiles?: MessageReference[]
  references?: MessageReference[]
  toolCalls?: ToolCallRecord[]
}

interface ChatState {
  conversations: Conversation[]
  activeConversationId: string | null
  messages: DisplayMessage[]
  isStreaming: boolean
  streamingContent: string
  maxHistoryMessages: number

  createConversation: () => string
  deleteConversation: (id: string) => void
  setActiveConversation: (id: string | null) => void
  renameConversation: (id: string, title: string) => void

  addMessage: (
    role: DisplayMessage["role"],
    content: string,
    options?: AddMessageOptions,
  ) => string | null
  setMessages: (messages: DisplayMessage[]) => void
  setConversations: (conversations: Conversation[]) => void
  setStreaming: (streaming: boolean) => void
  appendStreamToken: (token: string) => void
  clearStreamingContent: () => void
  finalizeStream: (content: string, options?: AddMessageOptions) => void
  updateMessageToolCall: (
    messageId: string,
    toolCallId: string,
    patch: Partial<ToolCallRecord>,
  ) => void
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
    timestamp: Date.now(),
    conversationId,
    references: options?.references,
    mentionedFiles: options?.mentionedFiles,
    toolCalls: options?.toolCalls,
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  conversations: [],
  activeConversationId: null,
  messages: [],
  isStreaming: false,
  streamingContent: "",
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

  addMessage: (role, content, options) => {
    const { activeConversationId } = get()
    if (!activeConversationId) return null

    const newMessage = createDisplayMessage(activeConversationId, role, content, options)

    set((state) => {
      const convMessages = state.messages.filter(
        (message) => message.conversationId === activeConversationId && message.role === "user",
      )
      const updatedConversations =
        role === "user" && convMessages.length === 0
          ? state.conversations.map((conversation) =>
              conversation.id === activeConversationId
                ? {
                    ...conversation,
                    title: content.slice(0, 50),
                    updatedAt: Date.now(),
                  }
                : conversation,
            )
          : state.conversations.map((conversation) =>
              conversation.id === activeConversationId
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

  setMessages: (messages) => set({ messages }),

  setConversations: (conversations) => set({ conversations }),

  setStreaming: (isStreaming) => set({ isStreaming }),

  appendStreamToken: (token) =>
    set((state) => ({
      streamingContent: state.streamingContent + token,
    })),

  clearStreamingContent: () => set({ streamingContent: "" }),

  finalizeStream: (content, options) =>
    set((state) => {
      const { activeConversationId, conversations } = state
      if (!activeConversationId) {
        return {
          isStreaming: false,
          streamingContent: "",
        }
      }

      if (!content.trim()) {
        return {
          isStreaming: false,
          streamingContent: "",
        }
      }

      const newMessage = createDisplayMessage(activeConversationId, "assistant", content, options)

      return {
        isStreaming: false,
        streamingContent: "",
        messages: [...state.messages, newMessage],
        conversations: conversations.map((conversation) =>
          conversation.id === activeConversationId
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
      streamingContent: "",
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
            : toolCall.result ?? "",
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
