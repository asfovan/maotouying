import { useCallback, useMemo, useState } from "react"
import { Clock, MessageSquarePlus, Trash2 } from "lucide-react"
import { deleteFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { workspaceParentTabIconActionClass } from "@/components/layout/workspace-parent-tab-action"
import { normalizePath } from "@/lib/path-utils"
import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"
import { useAppStore } from "@/stores/app-store"
import { useChatStore, type Conversation } from "@/stores/chat-store"
import { showToast } from "@/stores/toast-store"
import { cn } from "@/lib/utils"

export type NewAssistantConversationDecision =
  | { action: "execute" }
  | { action: "reject"; message: string }

export const ASSISTANT_HISTORY_POPOVER_CLASS =
  "h-80 w-72 gap-0 overflow-hidden p-0"

export function decideNewAssistantConversation(params: {
  historyReady: boolean
  isStreaming: boolean
}): NewAssistantConversationDecision {
  if (!params.historyReady) {
    return {
      action: "reject",
      message: "当前案件的聊天历史尚未加载完成，请稍后重试。",
    }
  }

  if (params.isStreaming) {
    return {
      action: "reject",
      message: "请等待当前回复完成后再新建对话。",
    }
  }

  return { action: "execute" }
}

export function sortAssistantConversations(
  conversations: Conversation[],
): Conversation[] {
  return [...conversations].sort((left, right) => right.updatedAt - left.updatedAt)
}

export function AssistantConversationActions() {
  const currentCase = useAppStore((state) => state.currentCase)
  const openWorkspaceView = useAppStore((state) => state.openWorkspaceView)
  const conversations = useChatStore((state) => state.conversations)
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const persistenceCasePath = useChatStore((state) => state.persistenceCasePath)
  const persistenceReady = useChatStore((state) => state.persistenceReady)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const startNewConversation = useChatStore((state) => state.startNewConversation)
  const deleteConversation = useChatStore((state) => state.deleteConversation)
  const setActiveConversation = useChatStore((state) => state.setActiveConversation)
  const [historyOpen, setHistoryOpen] = useState(false)

  const historyReady = Boolean(
    currentCase
    && persistenceReady
    && persistenceCasePath
    && normalizeWorkspaceCasePath(currentCase.path)
      === normalizeWorkspaceCasePath(persistenceCasePath),
  )
  const sortedConversations = useMemo(
    () => sortAssistantConversations(conversations),
    [conversations],
  )

  const handleCreateConversation = useCallback(() => {
    if (!openWorkspaceView("assistant")) {
      return
    }

    const decision = decideNewAssistantConversation({ historyReady, isStreaming })
    if (decision.action === "reject") {
      showToast(decision.message, "warning")
      return
    }

    startNewConversation()
  }, [historyReady, isStreaming, openWorkspaceView, startNewConversation])

  const handleHistoryOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setHistoryOpen(false)
      return
    }

    if (openWorkspaceView("assistant")) {
      setHistoryOpen(true)
    }
  }, [openWorkspaceView])

  const handleSelectConversation = useCallback((conversationId: string) => {
    if (!openWorkspaceView("assistant")) {
      return
    }
    setActiveConversation(conversationId)
    setHistoryOpen(false)
  }, [openWorkspaceView, setActiveConversation])

  const handleDeleteConversation = useCallback(async (conversationId: string) => {
    deleteConversation(conversationId)
    if (!currentCase) {
      return
    }

    const root = normalizePath(currentCase.path)
    await deleteFile(`${root}/.zhenguo/chats/${conversationId}.json`).catch(() => {})
  }, [currentCase, deleteConversation])

  return (
    <div className="relative z-20 ml-1 flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={handleCreateConversation}
            className={workspaceParentTabIconActionClass(false)}
            aria-label="新建会话"
          >
            <MessageSquarePlus className="size-4" strokeWidth={1} aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">新建会话</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
          <Popover open={historyOpen} onOpenChange={handleHistoryOpenChange}>
            <PopoverTrigger
              render={
                <Button unstyled
                  variant="ghost"
                  type="button"
                  className={workspaceParentTabIconActionClass(historyOpen)}
                  aria-label="历史会话"
                  aria-expanded={historyOpen}
                />
              }
            >
              <Clock className="size-4" strokeWidth={1} aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent
              side="bottom"
              align="start"
              sideOffset={6}
              className={ASSISTANT_HISTORY_POPOVER_CLASS}
            >
              <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#E7E4DB] px-3">
                <span className="text-xs font-medium text-foreground">历史会话</span>
                {historyReady ? (
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {sortedConversations.length}
                  </span>
                ) : null}
              </div>

              <ScrollArea className="min-h-0 flex-1">
                {!historyReady ? (
                  <div className="flex h-full min-h-64 items-center justify-center px-4 text-center text-xs text-muted-foreground">
                    正在加载历史会话…
                  </div>
                ) : sortedConversations.length === 0 ? (
                  <div className="flex h-full min-h-64 items-center justify-center px-4 text-center text-xs text-muted-foreground">
                    暂无历史会话
                  </div>
                ) : (
                  <div className="space-y-1 p-1.5 pr-2.5">
                    {sortedConversations.map((conversation) => {
                      const active = conversation.id === activeConversationId
                      return (
                        <div
                          key={conversation.id}
                          className={cn(
                            "group flex min-w-0 items-stretch rounded-md transition-colors",
                            active
                              ? "bg-[#EAEAE7] text-emphasis"
                              : "text-foreground hover:bg-[#EAEAE7]",
                          )}
                        >
                          <Button unstyled
                            variant="ghost"
                            type="button"
                            onClick={() => handleSelectConversation(conversation.id)}
                            className="flex min-w-0 flex-1 items-center justify-start px-2 py-2 text-left text-xs"
                            aria-current={active ? "page" : undefined}
                          >
                            <span className="line-clamp-2 min-w-0 flex-1 leading-snug">
                              {conversation.title}
                            </span>
                          </Button>
                          <Button unstyled
                            variant="ghost"
                            type="button"
                            onClick={() => void handleDeleteConversation(conversation.id)}
                            className="my-1 mr-1 flex w-7 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-[background-color,color,opacity] hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                            aria-label={`删除会话：${conversation.title}`}
                          >
                            <Trash2 className="size-3" aria-hidden="true" />
                          </Button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </ScrollArea>
            </PopoverContent>
          </Popover>
        </TooltipTrigger>
        <TooltipContent side="bottom">历史会话</TooltipContent>
      </Tooltip>
    </div>
  )
}
