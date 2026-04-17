import { useCallback, useEffect, useRef } from "react"
import { MessageSquare, Plus, Trash2 } from "lucide-react"
import { streamChat, type ChatMessage as LLMMessage } from "@/lib/llm-client"
import { normalizePath } from "@/lib/path-utils"
import { deleteFile, listDirectory, readFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { useAppStore } from "@/stores/app-store"
import { useChatStore, type DisplayMessage, type MessageReference } from "@/stores/chat-store"
import { ChatInput } from "./chat-input"
import { ChatMessage, StreamingMessage } from "./chat-message"

function ConversationSidebar() {
  const conversations = useChatStore((s) => s.conversations)
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const createConversation = useChatStore((s) => s.createConversation)
  const deleteConversation = useChatStore((s) => s.deleteConversation)
  const setActiveConversation = useChatStore((s) => s.setActiveConversation)
  const currentCase = useAppStore((s) => s.currentCase)

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)

  const handleDeleteConversation = useCallback(
    async (conversationId: string) => {
      deleteConversation(conversationId)
      if (!currentCase) return
      const root = normalizePath(currentCase.path)
      await deleteFile(`${root}/.zhenguo/chats/${conversationId}.json`).catch(() => {})
    },
    [currentCase, deleteConversation]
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
  const currentCase = useAppStore((s) => s.currentCase)
  const llmConfig = useAppStore((s) => s.llmConfig)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const allMessages = useChatStore((s) => s.messages)
  const isStreaming = useChatStore((s) => s.isStreaming)
  const streamingContent = useChatStore((s) => s.streamingContent)
  const addMessage = useChatStore((s) => s.addMessage)
  const setStreaming = useChatStore((s) => s.setStreaming)
  const appendStreamToken = useChatStore((s) => s.appendStreamToken)
  const finalizeStream = useChatStore((s) => s.finalizeStream)
  const createConversation = useChatStore((s) => s.createConversation)
  const removeLastAssistantMessage = useChatStore((s) => s.removeLastAssistantMessage)
  const maxHistoryMessages = useChatStore((s) => s.maxHistoryMessages)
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

  const buildSystemMessages = useCallback(async (): Promise<LLMMessage[]> => {
    const systemParts = [
      "你是榛果 AI 办案助手。",
      "回答应清晰、谨慎、可执行。",
      "如果上下文不足，要明确指出。",
    ]

    if (currentCase) {
      systemParts.push(`当前案件：${currentCase.name}`)
      if (currentCase.caseNumber) {
        systemParts.push(`案号：${currentCase.caseNumber}`)
      }
      if (currentCase.caseType) {
        systemParts.push(`案由：${currentCase.caseType}`)
      }
    }

    return [{ role: "system", content: systemParts.join("\n\n") }]
  }, [currentCase])

  const augmentMessageWithMentions = useCallback(
    async (message: DisplayMessage): Promise<LLMMessage> => {
      if (message.role !== "user" || !message.mentionedFiles || message.mentionedFiles.length === 0) {
        return { role: message.role, content: message.content }
      }

      const sections = await Promise.all(
        message.mentionedFiles.map(async (file): Promise<string> => {
          try {
            const fileContent = await readFile(file.path)
            const excerpt = fileContent.slice(0, Math.max(2048, llmConfig.maxContextSize / 8))
            return [
              `引用文件：${file.title}`,
              `文件路径：${file.path}`,
              `文件内容节选：\n${excerpt}`,
            ].join("\n")
          } catch {
            return [`引用文件：${file.title}`, `文件路径：${file.path}`].join("\n")
          }
        }),
      )

      return {
        role: message.role,
        content: `${message.content}\n\n${sections.join("\n\n")}`,
      }
    },
    [llmConfig.maxContextSize],
  )

  const handleSend = useCallback(
    async (text: string, mentionedFiles?: MessageReference[]) => {
      let conversationId = useChatStore.getState().activeConversationId
      if (!conversationId) {
        conversationId = createConversation()
      }

      addMessage("user", text, { mentionedFiles })
      setStreaming(true)
      abortRef.current?.abort()
      abortRef.current = new AbortController()

      const history = useChatStore
        .getState()
        .getActiveMessages()
        .slice(-maxHistoryMessages)
      const llmHistory = await Promise.all(
        history.map((message) => augmentMessageWithMentions(message)),
      )
      const messages = [
        ...(await buildSystemMessages()),
        ...llmHistory,
      ]

      let finalContent = ""

      await streamChat(
        llmConfig,
        messages,
        {
          onToken: (token) => {
            finalContent += token
            appendStreamToken(token)
          },
          onDone: () => {
            finalizeStream(finalContent)
          },
          onError: (error) => {
            console.error("Chat request failed:", error)
            finalizeStream("")
            addMessage("system", `请求失败：${error.message}`)
          },
        },
        abortRef.current.signal
      )
    },
    [
      addMessage,
      appendStreamToken,
      augmentMessageWithMentions,
      buildSystemMessages,
      createConversation,
      finalizeStream,
      llmConfig,
      maxHistoryMessages,
      setStreaming,
    ]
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
              {isStreaming && <StreamingMessage content={streamingContent} />}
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
