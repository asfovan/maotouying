import { Textarea } from "@/components/ui/textarea"
import { useCallback, useRef, useState } from "react"
import { Send, Square, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ChatModelToolbar } from "@/components/chat/chat-model-toolbar"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import type { MessageReference } from "@/stores/chat-store"
import { saveLlmConfig } from "@/lib/project-store"
import { useBalanceState } from "@/stores/auth-store"
import { getProviderAccessState } from "@/lib/zhenguo-models"
import { INSUFFICIENT_BALANCE_MESSAGE } from "@/lib/llm-config"
import { showToast } from "@/stores/toast-store"

interface ChatInputProps {
  conversationSidebarVisible?: boolean
  onSend: (text: string, mentionedFiles?: MessageReference[]) => void
  onStop: () => void
  onCreateConversation?: () => void
  onToggleConversationSidebar?: () => void
  isStreaming: boolean
  placeholder?: string
}

export function ChatInput({
  conversationSidebarVisible,
  onSend,
  onStop,
  onCreateConversation,
  onToggleConversationSidebar,
  isStreaming,
  placeholder,
}: ChatInputProps) {
  const [value, setValue] = useState("")
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const balanceState = useBalanceState()
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)
  const pendingChatMentions = useAppStore((state) => state.pendingChatMentions)
  const removePendingChatMention = useAppStore((state) => state.removePendingChatMention)
  const clearPendingChatMentions = useAppStore((state) => state.clearPendingChatMentions)
  const balanceInsufficient = getProviderAccessState(
    llmConfig.selectedProvider,
    llmConfig.apiKeys,
    balanceState,
  ) === "insufficient-balance"

  const persistLlmConfig = useCallback(
    (nextConfig: LlmConfig) => {
      setLlmConfig(nextConfig)
      void saveLlmConfig(nextConfig).catch((error) => {
        console.error("Failed to persist LLM config:", error)
      })
    },
    [setLlmConfig],
  )

  const handleInput = useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => {
    setValue(event.target.value)
    const textarea = event.target
    textarea.style.height = "auto"
    textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`
  }, [])

  const handleSend = useCallback(() => {
    const trimmed = value.trim()
    if (!trimmed || isStreaming) return
    if (balanceInsufficient) {
      showToast(INSUFFICIENT_BALANCE_MESSAGE, "warning")
      return
    }

    const mentionPrefix = pendingChatMentions
      .map((item) => item.kind === "directory" ? `\`@${item.title}/\`` : `\`@${item.title}\``)
      .join(" ")
    const composed = mentionPrefix ? `${mentionPrefix}\n${trimmed}` : trimmed

    onSend(composed, pendingChatMentions)
    setValue("")
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto"
    }
  }, [balanceInsufficient, isStreaming, onSend, pendingChatMentions, value])

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault()
        handleSend()
      }
    },
    [handleSend],
  )

  return (
    <div className="flex items-end gap-2 p-3">
      <div className="flex-1 rounded-md border bg-transparent px-3 py-2">
        {pendingChatMentions.length > 0 && (
          <div className="relative mb-2 rounded-md border bg-muted/20 p-2 pr-9">
            <div className="flex flex-wrap gap-2">
              {pendingChatMentions.map((mention) => (
                <span
                  key={mention.path}
                  className="inline-flex items-center gap-1 rounded-md bg-[#E7E4DB] px-2 py-1 font-mono text-xs text-slate-700 dark:text-slate-300"
                >
                  <span>{mention.kind === "directory" ? "📁" : "📄"}</span>
                  <span>{mention.kind === "directory" ? `\`@${mention.title}/\`` : `\`@${mention.title}\``}</span>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onClick={() => removePendingChatMention(mention.path)}
                    className="rounded p-0.5 opacity-70 hover:bg-surface-hover hover:opacity-100"
                    aria-label={`移除 ${mention.title}`}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </span>
              ))}
            </div>
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={clearPendingChatMentions}
              className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              aria-label="移除全部引用文件"
              tooltip="全部移除"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        <Textarea
          ref={textareaRef}
          value={value}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          placeholder={placeholder ?? "输入消息..."}
          disabled={isStreaming}
          rows={1}
          className="min-h-0 w-full resize-none rounded-none border-0 bg-transparent p-0 text-sm placeholder:text-muted-foreground focus-visible:ring-0 disabled:cursor-not-allowed disabled:opacity-50"
          style={{ maxHeight: "120px", overflowY: "auto" }}
        />
        <ChatModelToolbar
          config={llmConfig}
          conversationSidebarVisible={conversationSidebarVisible}
          onChange={persistLlmConfig}
          onCreateConversation={onCreateConversation}
          onToggleConversationSidebar={onToggleConversationSidebar}
        />
      </div>
      {isStreaming ? (
        <Button
          variant="destructive"
          size="icon"
          onClick={onStop}
          className="shrink-0"
          tooltip="停止生成"
        >
          <Square className="h-4 w-4" />
        </Button>
      ) : (
        <Button
          size="icon"
          onClick={handleSend}
          disabled={!value.trim() || balanceInsufficient}
          className="shrink-0"
          tooltip={balanceInsufficient ? INSUFFICIENT_BALANCE_MESSAGE : "发送消息"}
        >
          <Send className="h-4 w-4" />
        </Button>
      )}
    </div>
  )
}
