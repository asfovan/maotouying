import { useRef, useState, useCallback } from "react"
import { Send, Square, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAppStore } from "@/stores/app-store"
import type { MessageReference } from "@/stores/chat-store"
import {
  defaultModelForChannel,
  modelsForChannel,
  normalizeZhenguoModel,
  type ZhenguoChannel,
} from "@/lib/zhenguo-models"
import { saveLlmConfig } from "@/lib/project-store"

interface ChannelButtonProps {
  active: boolean
  label: string
  onClick: () => void
}

function ChannelButton({ active, label, onClick }: ChannelButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md border px-2 py-1 transition-colors ${
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border hover:bg-accent"
      }`}
    >
      {active && <span className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-500" />}
      {label}
    </button>
  )
}

interface ChatInputProps {
  onSend: (text: string, mentionedFiles?: MessageReference[]) => void
  onStop: () => void
  isStreaming: boolean
  placeholder?: string
}

export function ChatInput({ onSend, onStop, isStreaming, placeholder }: ChatInputProps) {
  const [value, setValue] = useState("")
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const llmConfig = useAppStore((s) => s.llmConfig)
  const setLlmConfig = useAppStore((s) => s.setLlmConfig)
  const pendingChatMentions = useAppStore((s) => s.pendingChatMentions)
  const removePendingChatMention = useAppStore((s) => s.removePendingChatMention)
  const clearPendingChatMentions = useAppStore((s) => s.clearPendingChatMentions)

  const persistLlmConfig = useCallback(
    (nextConfig: typeof llmConfig) => {
      setLlmConfig(nextConfig)
      void saveLlmConfig(nextConfig).catch((error) => {
        console.error("Failed to persist LLM config:", error)
      })
    },
    [setLlmConfig],
  )

  const switchChannel = useCallback(
    (channel: ZhenguoChannel) => {
      if (llmConfig.zhenguoChannel === channel) {
        return
      }

      persistLlmConfig({
        ...llmConfig,
        zhenguoChannel: channel,
        zhenguoModel: defaultModelForChannel(channel),
      })
    },
    [llmConfig, persistLlmConfig],
  )

  const channelModels = modelsForChannel(llmConfig.zhenguoChannel)
  const selectedZhenguoModel = normalizeZhenguoModel(llmConfig.zhenguoChannel, llmConfig.zhenguoModel)

  const handleInput = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setValue(e.target.value)
    const ta = e.target
    ta.style.height = "auto"
    ta.style.height = `${Math.min(ta.scrollHeight, 120)}px`
  }, [])

  const handleSend = useCallback(() => {
    const trimmed = value.trim()
    if (!trimmed || isStreaming) return

    const mentionPrefix = pendingChatMentions
      .map((item) => item.kind === "directory" ? `\`@${item.title}/\`` : `\`@${item.title}\``)
      .join(" ")
    const composed = mentionPrefix ? `${mentionPrefix}\n${trimmed}` : trimmed

    onSend(composed, pendingChatMentions)
    setValue("")
    clearPendingChatMentions()
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto"
    }
  }, [clearPendingChatMentions, isStreaming, onSend, pendingChatMentions, value])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault()
        handleSend()
      }
    },
    [handleSend],
  )

  return (
    <div className="flex items-end gap-2 border-t p-3">
      <div className="flex-1 rounded-md border bg-background px-3 py-2">
        {pendingChatMentions.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {pendingChatMentions.map((mention) => (
              <span
                key={mention.path}
                className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-mono text-xs text-slate-700 dark:text-slate-300"
              >
                <span>{mention.kind === "directory" ? "📁" : "📄"}</span>
                <span>{mention.kind === "directory" ? `\`@${mention.title}/\`` : `\`@${mention.title}\``}</span>
                <button
                  type="button"
                  onClick={() => removePendingChatMention(mention.path)}
                  className="rounded p-0.5 opacity-70 hover:bg-background hover:opacity-100"
                  aria-label={`移除 ${mention.title}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          placeholder={placeholder ?? "输入消息..."}
          disabled={isStreaming}
          rows={1}
          className="w-full resize-none bg-transparent text-sm placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          style={{ maxHeight: "120px", overflowY: "auto" }}
        />
        {llmConfig.provider === "zhenguoai" && (
          <div className="mt-2 flex items-center gap-2 border-t pt-2 text-xs">
            <ChannelButton
              active={llmConfig.zhenguoChannel === "claude"}
              label="Claude"
              onClick={() => switchChannel("claude")}
            />
            <ChannelButton
              active={llmConfig.zhenguoChannel === "openai"}
              label="OpenAI"
              onClick={() => switchChannel("openai")}
            />
            <span className="ml-auto text-muted-foreground">Model:</span>
            <select
              value={selectedZhenguoModel}
              onChange={(e) =>
                persistLlmConfig({
                  ...llmConfig,
                  zhenguoModel: e.target.value,
                })
              }
              className="rounded-md border bg-background px-2 py-1 text-xs focus:outline-none"
            >
              {channelModels.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {isStreaming ? (
        <Button
          variant="destructive"
          size="icon"
          onClick={onStop}
          className="shrink-0"
          title="停止生成"
        >
          <Square className="h-4 w-4" />
        </Button>
      ) : (
        <Button
          size="icon"
          onClick={handleSend}
          disabled={!value.trim()}
          className="shrink-0"
          title="发送消息"
        >
          <Send className="h-4 w-4" />
        </Button>
      )}
    </div>
  )
}
