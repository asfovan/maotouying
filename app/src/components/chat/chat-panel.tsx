import { useCallback, useEffect, useRef } from "react"
import { MessageSquare, Plus, Trash2 } from "lucide-react"
import { normalizePath } from "@/lib/path-utils"
import { deleteFile, listDirectory } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { useAppStore } from "@/stores/app-store"
import { useChatStore, chatMessagesToLLM, type MessageReference } from "@/stores/chat-store"
import { showToast } from "@/stores/toast-store"
import { buildMentionContext, createToolCallRecords, executeToolCall, TOOL_DEFINITIONS } from "@/lib/ai-tools"
import { runConversation } from "@/lib/ai-tool-runner"
import type { ChatMessage as LLMMessage } from "@/lib/llm-client"
import { ChatInput } from "./chat-input"
import { ChatMessage, StreamingMessage } from "./chat-message"

function ConversationSidebar() {
  const conversations = useChatStore((state) => state.conversations)
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const createConversation = useChatStore((state) => state.createConversation)
  const deleteConversation = useChatStore((state) => state.deleteConversation)
  const setActiveConversation = useChatStore((state) => state.setActiveConversation)
  const currentCase = useAppStore((state) => state.currentCase)

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)

  const handleDeleteConversation = useCallback(
    async (conversationId: string) => {
      deleteConversation(conversationId)
      if (!currentCase) return
      const root = normalizePath(currentCase.path)
      await deleteFile(`${root}/.zhenguo/chats/${conversationId}.json`).catch(() => {})
    },
    [currentCase, deleteConversation],
  )

  return (
    <div className="flex h-full w-52 shrink-0 flex-col border-r bg-muted/20">
      <div className="border-b p-2">
        <Button
          variant="outline"
          size="sm"
          className="w-full gap-2"
          onClick={() => createConversation()}
        >
          <Plus className="h-3.5 w-3.5" />
          新对话
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {sorted.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            暂无对话
          </p>
        ) : (
          sorted.map((conversation) => {
            const isActive = conversation.id === activeConversationId
            return (
              <button
                key={conversation.id}
                onClick={() => setActiveConversation(conversation.id)}
                className={`group mx-1 my-0.5 flex w-[calc(100%-0.5rem)] items-start justify-between rounded-md px-2 py-2 text-left text-xs transition-colors ${
                  isActive
                    ? "bg-primary/10 text-primary"
                    : "text-foreground hover:bg-accent"
                }`}
              >
                <span className="line-clamp-2 flex-1 leading-snug">
                  {conversation.title}
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(event) => {
                    event.stopPropagation()
                    void handleDeleteConversation(conversation.id)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      event.stopPropagation()
                      void handleDeleteConversation(conversation.id)
                    }
                  }}
                  className="ml-2 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

interface ChatPanelProps {
  compact?: boolean
  showConversationSidebar?: boolean
}

export function ChatPanel({
  compact = false,
  showConversationSidebar,
}: ChatPanelProps) {
  const currentCase = useAppStore((state) => state.currentCase)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const allMessages = useChatStore((state) => state.messages)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const streamingContent = useChatStore((state) => state.streamingContent)
  const addMessage = useChatStore((state) => state.addMessage)
  const setStreaming = useChatStore((state) => state.setStreaming)
  const appendStreamToken = useChatStore((state) => state.appendStreamToken)
  const clearStreamingContent = useChatStore((state) => state.clearStreamingContent)
  const finalizeStream = useChatStore((state) => state.finalizeStream)
  const updateMessageToolCall = useChatStore((state) => state.updateMessageToolCall)
  const createConversation = useChatStore((state) => state.createConversation)
  const removeLastAssistantMessage = useChatStore((state) => state.removeLastAssistantMessage)
  const maxHistoryMessages = useChatStore((state) => state.maxHistoryMessages)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  const activeMessages = activeConversationId
    ? allMessages.filter((message) => message.conversationId === activeConversationId)
    : []

  useEffect(() => {
    const container = scrollContainerRef.current
    if (container) {
      container.scrollTop = container.scrollHeight
    }
  }, [activeMessages, streamingContent])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const buildSystemMessages = useCallback(
    async (mentions: MessageReference[] = []): Promise<LLMMessage[]> => {
      const systemParts = ["你是榛果 AI 办案助手。", "回答应清晰、谨慎、可执行。", "如果上下文不足，要明确指出。"]

      if (currentCase) {
        systemParts.push(`当前案件：${currentCase.name}`)
        if (currentCase.caseNumber) {
          systemParts.push(`案号：${currentCase.caseNumber}`)
        }
        if (currentCase.caseType) {
          systemParts.push(`案由：${currentCase.caseType}`)
        }
      }

      systemParts.push(
        "你可以调用以下工具读取案件目录内的文件：",
        "- read_file(path, offset?, limit?)：读取文件文本内容",
        "- list_directory(path, recursive?, max_entries?)：列出目录项",
        "- search_in_directory(path, query, case_sensitive?, max_results?)：在目录内搜索关键词",
        "调用原则：",
        "1. 如果用户指向具体文件（@file），先 read_file 读该文件再回答",
        "2. 如果用户指向文件夹（@folder/）且问题是“有没有/哪些/检索类”，优先 search_in_directory",
        "3. 文件夹问题是“总览/概括类”，先 list_directory 再挑关键文件 read_file",
        "4. 工具最多可调用 5 轮，请规划好每一轮的目标",
      )

      const messages: LLMMessage[] = [{ role: "system", content: systemParts.join("\n\n") }]

      if (mentions.length > 0 && currentCase) {
        const mentionContext = await buildMentionContext(mentions, currentCase.path)
        if (mentionContext) {
          messages.push({ role: "system", content: mentionContext })
        }
      }

      return messages
    },
    [currentCase],
  )

  const handleSend = useCallback(
    async (text: string, mentionedFiles: MessageReference[] = []) => {
      if (!currentCase) {
        addMessage("system", "请先打开案件后再使用问 AI。")
        return
      }

      if (!useChatStore.getState().activeConversationId) {
        createConversation()
      }

      addMessage("user", text, { mentionedFiles })
      clearStreamingContent()
      setStreaming(true)
      abortRef.current?.abort()
      abortRef.current = new AbortController()

      const history = useChatStore
        .getState()
        .getActiveMessages()
        .slice(-maxHistoryMessages)

      const llmMessages = [
        ...(await buildSystemMessages(mentionedFiles)),
        ...chatMessagesToLLM(history),
      ]

      const toolCallMessageIds = new Map<string, string>()
      let finalContent = ""
      let toolLimitExceeded = false

      try {
        await runConversation({
          config: llmConfig,
          messages: llmMessages,
          tools: TOOL_DEFINITIONS,
          signal: abortRef.current.signal,
          executeToolCall: (call) => executeToolCall(call, currentCase.path),
          onAssistantContent: (token) => {
            finalContent += token
            appendStreamToken(token)
          },
          onAssistantToolCalls: (calls, content) => {
            clearStreamingContent()
            finalContent = ""

            const toolCalls = createToolCallRecords(calls)
            const messageId = addMessage("assistant", content, { toolCalls })
            if (!messageId) {
              return
            }

            for (const call of calls) {
              toolCallMessageIds.set(call.id, messageId)
            }
          },
          onToolResult: (call, result) => {
            const messageId = toolCallMessageIds.get(call.id)
            if (!messageId) return
            updateMessageToolCall(messageId, call.id, {
              result,
              endedAt: Date.now(),
            })
          },
          onToolError: (call, error) => {
            const messageId = toolCallMessageIds.get(call.id)
            if (!messageId) return
            updateMessageToolCall(messageId, call.id, {
              error,
              endedAt: Date.now(),
            })
          },
          onToolCallLimitExceeded: () => {
            toolLimitExceeded = true
            showToast("工具调用超过上限，已强制结束工具链路", "error")
          },
        })

        if (abortRef.current.signal.aborted) {
          if (finalContent.trim()) {
            finalizeStream(finalContent)
          } else {
            clearStreamingContent()
            setStreaming(false)
          }
          return
        }

        if (finalContent.trim()) {
          finalizeStream(finalContent)
        } else {
          clearStreamingContent()
          setStreaming(false)
          if (toolLimitExceeded) {
            addMessage("system", "工具调用超过上限，模型未返回最终文本。")
          }
        }
      } catch (error) {
        console.error("Chat request failed:", error)
        clearStreamingContent()
        setStreaming(false)
        addMessage("system", `请求失败：${error instanceof Error ? error.message : String(error)}`)
      }
    },
    [
      addMessage,
      appendStreamToken,
      buildSystemMessages,
      clearStreamingContent,
      createConversation,
      currentCase,
      finalizeStream,
      llmConfig,
      maxHistoryMessages,
      setStreaming,
      updateMessageToolCall,
    ],
  )

  const handleStop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const handleRegenerate = useCallback(async () => {
    const lastUserMessage = [...activeMessages].reverse().find((message) => message.role === "user")
    if (!lastUserMessage) return
    removeLastAssistantMessage()
    await handleSend(lastUserMessage.content, lastUserMessage.mentionedFiles)
  }, [activeMessages, handleSend, removeLastAssistantMessage])

  const shouldShowConversationSidebar = showConversationSidebar ?? !compact

  const refreshFileTree = useCallback(async () => {
    if (!currentCase) {
      return
    }

    const tree = await listDirectory(currentCase.path)
    setFileTree(tree)
  }, [currentCase, setFileTree])

  const hasPendingToolCall = [...activeMessages]
    .reverse()
    .some((message) => message.role === "assistant" && message.toolCalls?.some((call) => !call.endedAt))
  const showStreamingMessage = isStreaming && (Boolean(streamingContent.trim()) || !hasPendingToolCall)

  return (
    <div className="flex h-full overflow-hidden">
      {shouldShowConversationSidebar && <ConversationSidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={scrollContainerRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {activeMessages.length === 0 && !isStreaming ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted-foreground">
              <MessageSquare className="h-8 w-8" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">AI 办案助手已就绪</p>
                <p className="text-xs">
                  你可以就当前案件提问，也可以从文件树右键选择“问 AI”引用材料。
                </p>
              </div>
            </div>
          ) : (
            <>
              {activeMessages.map((message, index) => (
                <ChatMessage
                  key={message.id}
                  message={message}
                  isLastAssistant={
                    message.role === "assistant" &&
                    index === activeMessages.map((item) => item.role).lastIndexOf("assistant")
                  }
                  onRegenerate={handleRegenerate}
                  onSaved={() => {
                    void refreshFileTree()
                  }}
                />
              ))}
              {showStreamingMessage && <StreamingMessage content={streamingContent} />}
            </>
          )}
        </div>

        <ChatInput
          onSend={(text, mentionedFiles) => {
            void handleSend(text, mentionedFiles)
          }}
          onStop={handleStop}
          isStreaming={isStreaming}
          placeholder="输入案件问题..."
        />
      </div>
    </div>
  )
}
