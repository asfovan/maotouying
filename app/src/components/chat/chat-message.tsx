import { useCallback, useState } from "react"
import { Bot, User, Copy, Check, RefreshCw, NotebookPen, FilePenLine } from "lucide-react"
import type { DisplayMessage } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { SaveAssistantMessageDialog } from "@/components/chat/save-assistant-message-dialog"
import { ToolCallCard } from "@/components/chat/tool-call-card"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

interface ChatMessageProps {
  message: DisplayMessage
  isLastAssistant?: boolean
  onRegenerate?: () => void
  onSaved?: (savedPath: string) => void
}

export function ChatMessage({
  message,
  isLastAssistant = false,
  onRegenerate,
  onSaved,
}: ChatMessageProps) {
  const isUser = message.role === "user"
  const isAssistant = message.role === "assistant"
  const [hovered, setHovered] = useState(false)
  const [saveTarget, setSaveTarget] = useState<"drafts" | "notes" | null>(null)
  const currentCase = useAppStore((s) => s.currentCase)
  const conversationTitle = useChatStore((s) =>
    s.conversations.find((conversation) => conversation.id === message.conversationId)?.title,
  )

  return (
    <div
      className={`flex gap-2 ${isUser ? "flex-row-reverse" : "flex-row"}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
          isUser
            ? "bg-primary text-primary-foreground"
            : "bg-muted text-muted-foreground"
        }`}
      >
        {isUser ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
      </div>
      <div className="max-w-[85%] space-y-2">
        {isUser && message.mentionedFiles?.length ? (
          <div className={`flex flex-wrap gap-2 ${isUser ? "justify-end" : "justify-start"}`}>
            {message.mentionedFiles.map((mention) => (
              <span
                key={mention.path}
                className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-mono text-xs text-muted-foreground"
              >
                <span>{mention.kind === "directory" ? "📁" : "📄"}</span>
                <span>{mention.kind === "directory" ? `@${mention.title}/` : `@${mention.title}`}</span>
              </span>
            ))}
          </div>
        ) : null}

        {isAssistant && message.toolCalls?.length ? (
          <div className="space-y-2">
            {message.toolCalls.map((call) => (
              <ToolCallCard key={call.id} call={call} />
            ))}
          </div>
        ) : null}

        {(isUser || message.content.trim()) && (
          <div
            className={`rounded-lg px-3 py-2 text-sm ${
              isUser
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-foreground"
            }`}
          >
            {isUser ? (
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
            ) : (
              <div className="prose prose-sm max-w-none dark:prose-invert">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {message.content}
                </ReactMarkdown>
              </div>
            )}
          </div>
        )}

        {isAssistant && (
          <div className="flex items-center gap-1">
            <CopyButton content={message.content} />
            {currentCase && message.content.trim() && (
              <>
                <button
                  type="button"
                  onClick={() => setSaveTarget("drafts")}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                  title="保存到草稿"
                >
                  <FilePenLine className="h-3 w-3" />
                  保存到草稿
                </button>
                <button
                  type="button"
                  onClick={() => setSaveTarget("notes")}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                  title="保存到笔记"
                >
                  <NotebookPen className="h-3 w-3" />
                  保存到笔记
                </button>
              </>
            )}
            {hovered && isLastAssistant && onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                title="重新生成"
              >
                <RefreshCw className="h-3 w-3" />
                重新生成
              </button>
            )}
          </div>
        )}
      </div>

      {currentCase && saveTarget && (
        <SaveAssistantMessageDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setSaveTarget(null)
            }
          }}
          content={message.content}
          target={saveTarget}
          conversationTitle={conversationTitle}
          casePath={currentCase.path}
          onSaved={onSaved}
        />
      )}
    </div>
  )
}

export function StreamingMessage({ content }: { content: string }) {
  return (
    <div className="flex gap-2">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Bot className="h-4 w-4" />
      </div>
      <div className="max-w-[85%] rounded-lg bg-muted px-3 py-2 text-sm text-foreground">
        <div className="prose prose-sm max-w-none dark:prose-invert">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {content || "思考中..."}
          </ReactMarkdown>
        </div>
      </div>
    </div>
  )
}

function CopyButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(content)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }, [content])

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
      title="复制"
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {copied ? "已复制" : "复制"}
    </button>
  )
}
