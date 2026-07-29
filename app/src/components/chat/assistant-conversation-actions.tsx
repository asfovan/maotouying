import { useCallback, useMemo, useRef, useState } from "react"
import { Clock, MessageSquarePlus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { workspaceParentTabIconActionClass } from "@/components/layout/workspace-parent-tab-action"
import { useAssistantConversationStarter } from "@/hooks/use-assistant-conversation-starter"
import { useAppStore } from "@/stores/app-store"
import { useChatStore, type Conversation } from "@/stores/chat-store"
import { cn } from "@/lib/utils"
import { loadChatConversation } from "@/lib/persist"
import { cancelActiveChatForConversationDeletion } from "@/lib/use-chat-send"
import { showErrorToast } from "@/stores/toast-store"

export const ASSISTANT_HISTORY_POPOVER_CLASS =
  "h-80 w-72 gap-0 overflow-hidden p-0"
export const ASSISTANT_HISTORY_POPOVER_ALIGN = "end" as const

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
  const deleteConversation = useChatStore((state) => state.deleteConversation)
  const setActiveConversation = useChatStore((state) => state.setActiveConversation)
  const { historyReady, startAssistantConversation } = useAssistantConversationStarter()
  const [historyOpen, setHistoryOpen] = useState(false)
  const selectionGenerationRef = useRef(0)

  const sortedConversations = useMemo(
    () => sortAssistantConversations(conversations),
    [conversations],
  )

  const handleHistoryOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setHistoryOpen(false)
      return
    }

    if (openWorkspaceView("assistant")) {
      setHistoryOpen(true)
    }
  }, [openWorkspaceView])

  const ensureConversationLoaded = useCallback(async (conversationId: string) => {
    const state = useChatStore.getState()
    if (state.loadedConversationIds.includes(conversationId)) {
      return true
    }
    if (!currentCase) {
      return false
    }
    const loaded = await loadChatConversation(currentCase.path, conversationId)
    const latest = useChatStore.getState()
    if (
      useAppStore.getState().currentCase?.path !== currentCase.path
      || !latest.conversations.some((conversation) => conversation.id === conversationId)
    ) {
      return false
    }
    latest.hydrateConversationMessages(conversationId, loaded.messages, loaded.checkpoint)
    return true
  }, [currentCase])

  const handleSelectConversation = useCallback((conversationId: string) => {
    if (!openWorkspaceView("assistant")) {
      return
    }
    setHistoryOpen(false)
    const selectionGeneration = ++selectionGenerationRef.current
    void ensureConversationLoaded(conversationId)
      .then((loaded) => {
        if (loaded && selectionGenerationRef.current === selectionGeneration) {
          setActiveConversation(conversationId)
        }
      })
      .catch((error) => {
        if (selectionGenerationRef.current === selectionGeneration) {
          showErrorToast(error, { operation: "加载聊天会话" })
        }
      })
  }, [ensureConversationLoaded, openWorkspaceView, setActiveConversation])

  const handleDeleteConversation = useCallback(async (conversationId: string) => {
    selectionGenerationRef.current += 1
    cancelActiveChatForConversationDeletion(conversationId)
    deleteConversation(conversationId)
    if (!currentCase) {
      return
    }

    const nextActiveId = useChatStore.getState().activeConversationId
    if (nextActiveId) {
      await ensureConversationLoaded(nextActiveId).catch((error) => {
        showErrorToast(error, { operation: "加载聊天会话" })
      })
    }
  }, [currentCase, deleteConversation, ensureConversationLoaded])

  return (
    <div
      role="group"
      aria-label="AI 会话操作"
      className="relative z-20 ml-auto flex h-7 shrink-0 items-center rounded-full bg-workspace/70 shadow-[inset_0_0_0_1px_#D8D5CC]"
    >
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={startAssistantConversation}
            className={workspaceParentTabIconActionClass(false)}
            aria-label="新建会话"
          >
            <MessageSquarePlus className="size-4" strokeWidth={1} aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">新建会话</TooltipContent>
      </Tooltip>

      <span className="mx-0.5 h-4 w-px shrink-0 bg-[#D8D5CC]" aria-hidden="true" />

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
              align={ASSISTANT_HISTORY_POPOVER_ALIGN}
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
