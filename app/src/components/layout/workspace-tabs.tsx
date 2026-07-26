import { Button } from "@/components/ui/button"
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  ArrowLeftRight,
  Ellipsis,
  Maximize2,
  X,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { restoreAssistantWindowFromMain } from "@/lib/assistant-window"
import { calculateWorkspaceTabOverflow } from "@/lib/workspace-tab-overflow"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import type { WorkspaceTab } from "@/types/workspace"
import { WORKSPACE_VIEW_ICONS } from "./workspace-view-icons"

interface WorkspaceTabsProps {
  children: ReactNode
  leftCollapsed: boolean
  leftToggleDisabled: boolean
  onToggleLeft: () => void
  rightCollapsed: boolean
  rightToggleDisabled: boolean
  onToggleRight: () => void
  onSwitchCase: () => void | Promise<void>
}

interface TabMeasurements {
  availableWidth: number
  naturalWidths: Record<string, number>
}

export function shouldShowAssistantFloatAction(
  activeTab: WorkspaceTab | undefined,
  assistantWindowFloating: boolean,
): boolean {
  return activeTab?.type === "view"
    && activeTab.view === "assistant"
    && !assistantWindowFloating
}

function WorkspaceTabIcon({ tab }: { tab: WorkspaceTab }) {
  if (tab.type === "file") {
    return <FileTypeIcon filePath={tab.path} />
  }

  const Icon = WORKSPACE_VIEW_ICONS[tab.view]
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" />
}

function SidebarToggleIcon({ side }: { side: "left" | "right" }) {
  return (
    <span
      className="relative block h-[15px] w-[17px] rounded-[5px] border border-current"
      aria-hidden="true"
    >
      <span
        className={cn(
          "absolute top-[3px] h-[7px] w-px rounded-full bg-current",
          side === "left" ? "left-[4px]" : "right-[4px]",
        )}
      />
    </span>
  )
}

function WorkspaceTabButton({
  tab,
  active,
  width,
  onClose,
}: {
  tab: WorkspaceTab
  active: boolean
  width: number
  onClose: (tabId: string) => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<div />}
        className={cn(
          "group/tab relative flex h-8 min-w-0 flex-none items-center overflow-hidden rounded-lg border border-transparent transition-[background-color,border-color,box-shadow]",
          active
            ? "bg-subtab-selected font-medium shadow-[0_1px_2px_rgb(37_38_34_/_8%)]"
            : "bg-transparent hover:bg-surface-hover",
        )}
        style={{ width }}
      >
        <TabsTrigger
          value={tab.id}
          className="min-h-0 min-w-0 flex-1 self-stretch justify-start rounded-lg border-0 bg-transparent px-3 py-0 text-xs font-normal text-foreground shadow-none after:hidden hover:text-foreground focus-visible:border-0 focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60 data-active:bg-transparent data-active:font-medium data-active:shadow-none"
          style={{ height: "100%" }}
        >
          <WorkspaceTabIcon tab={tab} />
          <span className="min-w-0 truncate leading-5">{tab.title}</span>
        </TabsTrigger>
        {tab.closable ? (
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onClose(tab.id)
            }}
            className="absolute right-1 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-md bg-subtab-selected/95 text-muted-foreground opacity-0 shadow-[-6px_0_8px_var(--subtab-selected)] transition-[background-color,color,opacity] hover:bg-control-pressed hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100"
            aria-label={`关闭 ${tab.title}`}
          >
            <X className="size-3.5" />
          </Button>
        ) : null}
      </TooltipTrigger>
      <TooltipContent side="bottom" className="block max-w-sm whitespace-normal break-all">
        {tab.title}
      </TooltipContent>
    </Tooltip>
  )
}

export function WorkspaceTabs({
  children,
  leftCollapsed,
  leftToggleDisabled,
  onToggleLeft,
  rightCollapsed,
  rightToggleDisabled,
  onToggleRight,
  onSwitchCase,
}: WorkspaceTabsProps) {
  const currentCase = useAppStore((state) => state.currentCase)
  const tabs = useAppStore((state) => state.workspaceTabs)
  const activeTabId = useAppStore((state) => state.activeWorkspaceTabId)
  const assistantWindowFloating = useAppStore((state) => state.assistantWindowFloating)
  const activateWorkspaceTab = useAppStore((state) => state.activateWorkspaceTab)
  const closeWorkspaceTab = useAppStore((state) => state.closeWorkspaceTab)
  const closeAllWorkspaceTabs = useAppStore((state) => state.closeAllWorkspaceTabs)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const tabAreaRef = useRef<HTMLDivElement | null>(null)
  const measurementRefs = useRef(new Map<string, HTMLDivElement>())
  const [measurements, setMeasurements] = useState<TabMeasurements>({
    availableWidth: 0,
    naturalWidths: {},
  })

  const measureTabs = useCallback(() => {
    const availableWidth = tabAreaRef.current?.clientWidth ?? 0
    const naturalWidths = Object.fromEntries(
      tabs.map((tab) => [
        tab.id,
        Math.ceil(measurementRefs.current.get(tab.id)?.getBoundingClientRect().width ?? 96),
      ]),
    )
    setMeasurements((current) => {
      const widthsUnchanged = tabs.every(
        (tab) => current.naturalWidths[tab.id] === naturalWidths[tab.id],
      )
      if (current.availableWidth === availableWidth && widthsUnchanged) {
        return current
      }
      return { availableWidth, naturalWidths }
    })
  }, [tabs])

  useLayoutEffect(() => {
    measureTabs()
    if (typeof ResizeObserver === "undefined") {
      return
    }

    const observer = new ResizeObserver(measureTabs)
    if (tabAreaRef.current) {
      observer.observe(tabAreaRef.current)
    }
    for (const element of measurementRefs.current.values()) {
      observer.observe(element)
    }
    void document.fonts?.ready.then(measureTabs)
    return () => observer.disconnect()
  }, [measureTabs])

  const tabLayout = useMemo(
    () => calculateWorkspaceTabOverflow({
      tabs,
      activeTabId,
      availableWidth: measurements.availableWidth,
      naturalWidths: measurements.naturalWidths,
    }),
    [activeTabId, measurements, tabs],
  )
  const tabById = useMemo(
    () => new Map(tabs.map((tab) => [tab.id, tab])),
    [tabs],
  )
  const activeTab = tabById.get(activeTabId)
  const showAssistantFloatAction = shouldShowAssistantFloatAction(
    activeTab,
    assistantWindowFloating,
  )
  const visibleTabs = tabLayout.visibleIds
    .map((id) => tabById.get(id))
    .filter((tab): tab is WorkspaceTab => Boolean(tab))
  const overflowTabs = tabLayout.overflowIds
    .map((id) => tabById.get(id))
    .filter((tab): tab is WorkspaceTab => Boolean(tab))
  const hasClosableTabs = tabs.some((tab) => tab.closable)
  const leftToggleTitle = leftToggleDisabled
    ? "窗口宽度不足，请放大窗口后展开菜单"
    : leftCollapsed ? "展开菜单" : "折叠菜单"
  const rightToggleTitle = rightToggleDisabled
    ? "窗口宽度不足，请放大窗口后展开案件文件"
    : rightCollapsed ? "展开案件文件" : "折叠案件文件"
  const assistantFloatActionLabel = isStreaming
    ? "输出完成后可在浮动窗口打开"
    : "浮动窗口打开"

  return (
    <TooltipProvider delay={300}>
      <div className="flex h-full min-h-0 min-w-0 flex-col bg-parent-tab">
      <div className="relative flex h-[30px] shrink-0 items-end overflow-hidden">
        <Tooltip>
          <TooltipTrigger render={<span className="ml-2 inline-flex shrink-0" />}>
            <Button unstyled
              variant="ghost"
              type="button"
              disabled={leftToggleDisabled}
              onClick={onToggleLeft}
              className={cn(
                "flex h-7 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#DEDCD3] disabled:cursor-not-allowed disabled:opacity-45",
                !leftCollapsed && "bg-[#DEDCD3] text-[#495C52]",
              )}
              aria-label={leftToggleTitle}
            >
              <SidebarToggleIcon side="left" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{leftToggleTitle}</TooltipContent>
        </Tooltip>
        <div className="workspace-parent-tab-active z-10 ml-5 flex h-7 min-w-0 max-w-[min(32rem,70%)] items-center px-3 text-[13px] font-medium text-foreground">
          <TruncatedTextTooltip
            text={currentCase?.name ?? "案件"}
            className="min-w-0 truncate"
            side="bottom"
          />
        </div>
        <Tooltip>
          <TooltipTrigger render={<span className="relative z-20 ml-4 inline-flex" />}>
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={() => void onSwitchCase()}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-control-pressed hover:text-foreground"
              aria-label="切换案件"
            >
              <ArrowLeftRight className="size-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">切换案件</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<span className="ml-auto mr-2 inline-flex shrink-0" />}>
            <Button unstyled
              variant="ghost"
              type="button"
              disabled={rightToggleDisabled}
              onClick={onToggleRight}
              className={cn(
                "flex h-7 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#DEDCD3] disabled:cursor-not-allowed disabled:opacity-45",
                !rightCollapsed && "bg-[#DEDCD3] text-[#495C52]",
              )}
              aria-label={rightToggleTitle}
            >
              <SidebarToggleIcon side="right" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{rightToggleTitle}</TooltipContent>
        </Tooltip>
      </div>

      <div className="workspace-scrollbars min-h-0 min-w-0 flex-1 overflow-hidden rounded-[14px] bg-workspace">
        <Tabs
          value={activeTabId}
          onValueChange={(value) => {
            if (typeof value === "string") {
              activateWorkspaceTab(value)
            }
          }}
          className="flex h-full min-h-0 min-w-0 flex-col gap-0"
        >
          <div
            className="grid h-10 min-h-10 w-full shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center shadow-[inset_0_-1px_0_#E7E4DB]"
            aria-label="案件工作区标签与管理"
          >
            <div className="flex min-w-0 items-center overflow-hidden px-2">
              <div ref={tabAreaRef} className="flex min-w-0 flex-1 items-center overflow-hidden">
                <TabsList
                  variant="line"
                  className="flex h-10 min-w-0 flex-none items-center justify-start gap-1 rounded-none bg-transparent p-0"
                  aria-label="案件工作区标签"
                >
                  {visibleTabs.map((tab) => (
                    <WorkspaceTabButton
                      key={tab.id}
                      tab={tab}
                      active={tab.id === activeTabId}
                      width={tabLayout.widths[tab.id] ?? 96}
                      onClose={closeWorkspaceTab}
                    />
                  ))}
                </TabsList>

                {overflowTabs.length > 0 ? (
                  <Tooltip>
                    <TooltipTrigger render={<span className="ml-1 inline-flex shrink-0" />}>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          type="button"
                          className="flex h-7 w-9 items-center justify-center rounded-full border border-[#D8D5CC] bg-workspace px-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60"
                          aria-label={`${overflowTabs.length} 个已收起标签`}
                        >
                          +{overflowTabs.length}
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-72">
                          {overflowTabs.map((tab) => (
                            <div key={tab.id} className="flex min-w-0 items-stretch" role="presentation">
                              <DropdownMenuItem
                                className="min-w-0 flex-1 py-1.5 text-xs"
                                onClick={() => activateWorkspaceTab(tab.id)}
                              >
                                <WorkspaceTabIcon tab={tab} />
                                <TruncatedTextTooltip
                                  text={tab.title}
                                  tooltipText={tab.type === "file" ? tab.path : tab.title}
                                  className="flex-1"
                                  side="left"
                                />
                              </DropdownMenuItem>
                              {tab.closable ? (
                                <DropdownMenuItem
                                  className="ml-0.5 w-8 shrink-0 justify-center px-0 py-1.5"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    closeWorkspaceTab(tab.id)
                                  }}
                                  aria-label={`关闭 ${tab.title}`}
                                >
                                  <X className="size-3.5" />
                                </DropdownMenuItem>
                              ) : null}
                            </div>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {overflowTabs.length} 个已收起标签
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </div>
            </div>

            <div className="flex min-w-0 items-center justify-end gap-1 pr-[9px]">
              {showAssistantFloatAction ? (
                <Tooltip>
                  <TooltipTrigger render={<span className="inline-flex" />}>
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onClick={() => void restoreAssistantWindowFromMain()}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60"
                      aria-label={assistantFloatActionLabel}
                    >
                      <Maximize2 className="size-4" aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{assistantFloatActionLabel}</TooltipContent>
                </Tooltip>
              ) : null}

              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      type="button"
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60"
                      aria-label="管理工作区标签"
                    >
                      <Ellipsis className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-36">
                      <DropdownMenuItem
                        disabled={!hasClosableTabs}
                        onClick={() => closeAllWorkspaceTabs()}
                      >
                        <X className="size-4" />
                        关闭全部
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled className="text-xs text-muted-foreground">
                        AI 助手始终保留
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TooltipTrigger>
                <TooltipContent side="bottom">管理工作区标签</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none fixed left-[-10000px] top-0 flex h-8 items-center gap-1 opacity-0"
          >
            {tabs.map((tab) => (
              <div
                key={tab.id}
                ref={(element) => {
                  if (element) {
                    measurementRefs.current.set(tab.id, element)
                  } else {
                    measurementRefs.current.delete(tab.id)
                  }
                }}
                className="flex h-8 min-w-24 max-w-56 items-center gap-1.5 overflow-hidden rounded-lg border border-transparent px-3 text-xs whitespace-nowrap"
              >
                <WorkspaceTabIcon tab={tab} />
                <span>{tab.title}</span>
              </div>
            ))}
          </div>

          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            {children}
          </div>
        </Tabs>
      </div>
      </div>
    </TooltipProvider>
  )
}
