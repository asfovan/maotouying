import { MessageSquare, ChevronUp, ChevronDown } from "lucide-react"
import { useAppStore } from "@/stores/app-store"
import { ChatPanel } from "@/components/chat/chat-panel"

export function ChatBar() {
  const chatExpanded = useAppStore((s) => s.chatExpanded)
  const setChatExpanded = useAppStore((s) => s.setChatExpanded)

  if (!chatExpanded) {
    return (
      <button
        onClick={() => setChatExpanded(true)}
        className="flex w-full items-center justify-between border-t px-4 py-2 text-sm text-muted-foreground hover:bg-accent/50"
      >
        <span className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4" />
          AI 助手
        </span>
        <ChevronUp className="h-4 w-4" />
      </button>
    )
  }

  return (
    <div className="flex h-80 shrink-0 flex-col border-t">
      <button
        onClick={() => setChatExpanded(false)}
        className="flex w-full items-center justify-between border-b px-4 py-2 text-sm text-muted-foreground hover:bg-accent/50"
      >
        <span className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4" />
          AI 助手
        </span>
        <ChevronDown className="h-4 w-4" />
      </button>
      <div className="flex-1 overflow-hidden">
        <ChatPanel />
      </div>
    </div>
  )
}
