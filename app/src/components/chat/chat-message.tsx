import { useCallback, useState } from "react"
import { Bot, User, Copy, Check, RefreshCw, Database } from "lucide-react"
import { ChatMessageActionButton } from "@/components/chat/chat-message-action-button"
import { SaveAssistantActions } from "@/components/chat/save-assistant-actions"
import type { DisplayMessage } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { getSkill } from "@/lib/skills-registry"
import type { SaveTarget } from "@/lib/save-target"
import { SaveAssistantMessageDialog } from "@/components/chat/save-assistant-message-dialog"
import { SaveToEvidenceDialog } from "@/components/evidence/save-to-evidence-dialog"
import { CommitToMemoryButton } from "@/components/memory/commit-to-memory-button"
import { MarkdownContent } from "@/components/markdown/markdown-content"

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
  const isToolProgressMessage = isAssistant && Boolean(message.toolCalls?.length)
  const [hovered, setHovered] = useState(false)
  const [saveTarget, setSaveTarget] = useState<SaveTarget | null>(null)
  const [saveEvidenceOpen, setSaveEvidenceOpen] = useState(false)
  const currentCase = useAppStore((s) => s.currentCase)
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion)
  const conversationTitle = useChatStore((s) =>
    s.conversations.find((conversation) => conversation.id === message.conversationId)?.title,
  )
  const fallbackSkillLabel = message.skillMeta
    ? `已应用技能：${getSkill(message.skillMeta.skillId)?.name ?? "技能"}`
    : undefined
  const displayUserContent = isUser
    ? (message.displayContent ?? fallbackSkillLabel ?? message.content)
    : message.content

  if (isToolProgressMessage) {
    return null
  }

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

        {(isUser || message.content.trim()) && (
          <div
            className={`rounded-lg px-3 py-2 text-sm ${
              isUser
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-foreground"
            }`}
          >
            {isUser ? (
              <p className="whitespace-pre-wrap break-words">{displayUserContent}</p>
            ) : (
              <MarkdownContent content={message.content} />
            )}
          </div>
        )}

        {isAssistant && (
          <div className="flex items-center gap-1">
            <CopyButton content={message.content} />
            {currentCase && message.content.trim() && <SaveAssistantActions onSelectTarget={setSaveTarget} />}
            {currentCase && message.skillMeta?.skillId === "build_evidence_index" && message.content.trim() && (
              <ChatMessageActionButton
                icon={Database}
                label="保存到证据库"
                onClick={() => setSaveEvidenceOpen(true)}
              />
            )}
            {currentCase && message.content.trim() && (
              <CommitToMemoryButton casePath={currentCase.path} content={message.content} />
            )}
            {hovered && isLastAssistant && onRegenerate && (
              <ChatMessageActionButton
                icon={RefreshCw}
                label="重新生成"
                onClick={onRegenerate}
                iconOnly
              />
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
          defaultFilename={message.skillMeta?.defaultFilename}
          conversationTitle={conversationTitle}
          casePath={currentCase.path}
          onSaved={onSaved}
        />
      )}
      {currentCase && saveEvidenceOpen && (
        <SaveToEvidenceDialog
          open
          onOpenChange={setSaveEvidenceOpen}
          casePath={currentCase.path}
          markdown={message.content}
          onSaved={bumpDataVersion}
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
        <MarkdownContent content={content || "思考中..."} />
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
    <ChatMessageActionButton
      icon={copied ? Check : Copy}
      label={copied ? "已复制" : "复制"}
      onClick={() => {
        void handleCopy()
      }}
      title="复制"
    />
  )
}
