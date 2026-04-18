import { useCallback, useState } from "react"
import { Bot, User, Copy, Check, RefreshCw, NotebookPen, FilePenLine, Database, Timer } from "lucide-react"
import type { DisplayMessage } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { getSkill } from "@/lib/skills-registry"
import { SaveAssistantMessageDialog } from "@/components/chat/save-assistant-message-dialog"
import { SaveToEvidenceDialog } from "@/components/evidence/save-to-evidence-dialog"
import { SaveToTimelineDialog } from "@/components/timeline/save-to-timeline-dialog"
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
  const [saveTarget, setSaveTarget] = useState<"drafts" | "notes" | null>(null)
  const [saveEvidenceOpen, setSaveEvidenceOpen] = useState(false)
  const [saveTimelineOpen, setSaveTimelineOpen] = useState(false)
  const currentCase = useAppStore((s) => s.currentCase)
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion)
  const conversationTitle = useChatStore((s) =>
    s.conversations.find((conversation) => conversation.id === message.conversationId)?.title,
  )
  const skillSaveTarget = message.skillMeta?.defaultTarget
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
            {currentCase && message.content.trim() && (
              skillSaveTarget ? (
                <button
                  type="button"
                  onClick={() => setSaveTarget(skillSaveTarget)}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                  title={skillSaveTarget === "drafts" ? "保存到草稿" : "保存到笔记"}
                >
                  {skillSaveTarget === "drafts" ? (
                    <FilePenLine className="h-3 w-3" />
                  ) : (
                    <NotebookPen className="h-3 w-3" />
                  )}
                  {skillSaveTarget === "drafts" ? "保存到草稿" : "保存到笔记"}
                </button>
              ) : (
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
              )
            )}
            {currentCase && message.skillMeta?.skillId === "build_evidence_index" && message.content.trim() && (
              <button
                type="button"
                onClick={() => setSaveEvidenceOpen(true)}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                title="保存到证据库"
              >
                <Database className="h-3 w-3" />
                保存到证据库
              </button>
            )}
            {currentCase && message.skillMeta?.skillId === "extract_timeline" && message.content.trim() && (
              <button
                type="button"
                onClick={() => setSaveTimelineOpen(true)}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                title="保存到时间线"
              >
                <Timer className="h-3 w-3" />
                保存到时间线
              </button>
            )}
            {currentCase && message.content.trim() && (
              <CommitToMemoryButton casePath={currentCase.path} content={message.content} />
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
          defaultFilename={message.skillMeta?.defaultFilename}
          defaultTarget={message.skillMeta?.defaultTarget}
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
      {currentCase && saveTimelineOpen && (
        <SaveToTimelineDialog
          open
          onOpenChange={setSaveTimelineOpen}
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
