import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragCancelEvent,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  ArrowLeftRight,
  Columns2,
  Ellipsis,
  X,
} from "lucide-react"
import { AssistantConversationActions } from "@/components/chat/assistant-conversation-actions"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  type ResizableLayout,
} from "@/components/ui/resizable"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { useAssistantConversationStarter } from "@/hooks/use-assistant-conversation-starter"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { calculateWorkspaceTabOverflow } from "@/lib/workspace-tab-overflow"
import { ASSISTANT_TAB_ID } from "@/lib/workspace-session"
import { useAppStore } from "@/stores/app-store"
import type { WorkspacePaneId, WorkspacePaneState, WorkspaceTab } from "@/types/workspace"
import {
  workspaceParentTabActionClass,
  workspaceParentTabIconActionClass,
} from "./workspace-parent-tab-action"
import { WORKSPACE_VIEW_ICONS } from "./workspace-view-icons"

const WORKSPACE_PANE_MIN_SIZE = 240
export const WORKSPACE_SPLIT_LABEL = "向左分屏"

export function getDisplayedWorkspacePanes(
  panes: WorkspacePaneState[],
): WorkspacePaneState[] {
  return panes.length === 2 ? [panes[1]!, panes[0]!] : panes
}

interface WorkspaceTabsProps {
  children: (paneId: WorkspacePaneId, tabId: string) => ReactNode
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

interface DragTabData {
  paneId: WorkspacePaneId
  tabId: string
}

interface ActiveDragTab extends DragTabData {
  width: number
}

function sortableTabId(paneId: WorkspacePaneId, tabId: string) {
  return `${paneId}:${tabId}`
}

export function workspaceTabShowsTooltip(tabId: string): boolean {
  return tabId !== ASSISTANT_TAB_ID
}

function WorkspaceTabIcon({ tab }: { tab: WorkspaceTab }) {
  if (tab.type === "file") {
    return <FileTypeIcon filePath={tab.path} />
  }

  const Icon = WORKSPACE_VIEW_ICONS[tab.view]
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" />
}

function WorkspaceTabDragOverlay({
  tab,
  width,
  active,
}: {
  tab: WorkspaceTab
  width: number
  active: boolean
}) {
  return (
    <div
      className={cn(
        "pointer-events-none flex h-8 min-w-0 items-center gap-1.5 overflow-hidden rounded-lg border px-3 text-xs text-foreground opacity-50 shadow-[0_8px_24px_rgb(37_38_34_/_18%)]",
        active
          ? "border-transparent bg-subtab-selected font-medium"
          : "border-[#D8D5CC] bg-workspace",
      )}
      style={{ width }}
    >
      <WorkspaceTabIcon tab={tab} />
      <span className="min-w-0 truncate leading-5">{tab.title}</span>
    </div>
  )
}

function SidebarToggleIcon({ side }: { side: "left" | "right" }) {
  return (
    <span
      className="relative block h-[15px] w-[17px] rounded-[5px] border-[1px] border-current"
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

function SortableWorkspaceTab({
  paneId,
  tab,
  active,
  width,
  canClose,
  onClose,
}: {
  paneId: WorkspacePaneId
  tab: WorkspaceTab
  active: boolean
  width: number
  canClose: boolean
  onClose: (paneId: WorkspacePaneId, tabId: string) => void
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: sortableTabId(paneId, tab.id),
    data: { paneId, tabId: tab.id } satisfies DragTabData,
  })
  const showTooltip = workspaceTabShowsTooltip(tab.id)

  return (
    <Tooltip disabled={!showTooltip}>
      <TooltipTrigger
        render={<div ref={setNodeRef} />}
        className={cn(
          "group/tab relative flex h-8 min-w-0 flex-none items-center overflow-hidden rounded-lg border border-transparent transition-[background-color,border-color,box-shadow,opacity]",
          active
            ? "bg-subtab-selected font-medium shadow-[0_1px_2px_rgb(37_38_34_/_8%)]"
            : "bg-transparent hover:bg-surface-hover",
          isDragging && "z-20 opacity-50",
        )}
        style={{
          width,
          transform: CSS.Transform.toString(transform),
          transition,
        }}
      >
        <TabsTrigger
          ref={setActivatorNodeRef}
          value={tab.id}
          className="min-h-0 min-w-0 flex-1 self-stretch justify-start rounded-lg border-0 bg-transparent px-3 py-0 text-xs font-normal text-foreground shadow-none after:hidden hover:text-foreground focus-visible:border-0 focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60 data-active:bg-transparent data-active:font-medium data-active:shadow-none"
          style={{ height: "100%" }}
          {...attributes}
          {...listeners}
        >
          <WorkspaceTabIcon tab={tab} />
          <span className="min-w-0 truncate leading-5">{tab.title}</span>
        </TabsTrigger>
        {canClose ? (
          <Button unstyled
            variant="ghost"
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onClose(paneId, tab.id)
            }}
            className="absolute right-1 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-md bg-subtab-selected/95 text-muted-foreground opacity-0 shadow-[-6px_0_8px_var(--subtab-selected)] transition-[background-color,color,opacity] hover:bg-control-pressed hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100"
            aria-label={tab.id === ASSISTANT_TAB_ID
              ? "关闭当前 AI 会话并新建会话"
              : `关闭 ${tab.title}`}
          >
            <X className="size-3.5" />
          </Button>
        ) : null}
      </TooltipTrigger>
      {showTooltip ? (
        <TooltipContent side="bottom" className="block max-w-sm whitespace-normal break-all">
          {tab.title}
        </TooltipContent>
      ) : null}
    </Tooltip>
  )
}

function WorkspacePane({
  pane,
  focused,
  split,
  children,
}: {
  pane: WorkspacePaneState
  focused: boolean
  split: boolean
  children: (paneId: WorkspacePaneId, tabId: string) => ReactNode
}) {
  const activateWorkspaceTab = useAppStore((state) => state.activateWorkspaceTab)
  const closeWorkspaceTab = useAppStore((state) => state.closeWorkspaceTab)
  const closeAllWorkspaceTabs = useAppStore((state) => state.closeAllWorkspaceTabs)
  const focusWorkspacePane = useAppStore((state) => state.focusWorkspacePane)
  const splitWorkspace = useAppStore((state) => state.splitWorkspace)
  const { startAssistantConversation } = useAssistantConversationStarter()
  const tabAreaRef = useRef<HTMLDivElement | null>(null)
  const measurementRefs = useRef(new Map<string, HTMLDivElement>())
  const [measurements, setMeasurements] = useState<TabMeasurements>({
    availableWidth: 0,
    naturalWidths: {},
  })

  const measureTabs = useCallback(() => {
    const availableWidth = tabAreaRef.current?.clientWidth ?? 0
    const naturalWidths = Object.fromEntries(
      pane.tabs.map((tab) => [
        tab.id,
        Math.ceil(measurementRefs.current.get(tab.id)?.getBoundingClientRect().width ?? 96),
      ]),
    )
    setMeasurements((current) => {
      const widthsUnchanged = pane.tabs.every(
        (tab) => current.naturalWidths[tab.id] === naturalWidths[tab.id],
      )
      if (current.availableWidth === availableWidth && widthsUnchanged) {
        return current
      }
      return { availableWidth, naturalWidths }
    })
  }, [pane.tabs])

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
      tabs: pane.tabs,
      activeTabId: pane.activeTabId,
      availableWidth: measurements.availableWidth,
      naturalWidths: measurements.naturalWidths,
    }),
    [measurements, pane.activeTabId, pane.tabs],
  )
  const tabById = useMemo(
    () => new Map(pane.tabs.map((tab) => [tab.id, tab])),
    [pane.tabs],
  )
  const visibleTabs = tabLayout.visibleIds
    .map((id) => tabById.get(id))
    .filter((tab): tab is WorkspaceTab => Boolean(tab))
  const overflowTabs = tabLayout.overflowIds
    .map((id) => tabById.get(id))
    .filter((tab): tab is WorkspaceTab => Boolean(tab))
  const activeTab = tabById.get(pane.activeTabId) ?? pane.tabs[0]
  const splitDisabled = activeTab?.id === ASSISTANT_TAB_ID
  const hasClosableTabs = split ? pane.tabs.length > 0 : pane.tabs.some((tab) => tab.closable)
  const handleCloseWorkspaceTab = useCallback((paneId: WorkspacePaneId, tabId: string) => {
    if (tabId === ASSISTANT_TAB_ID) {
      startAssistantConversation()
      return
    }
    closeWorkspaceTab(paneId, tabId)
  }, [closeWorkspaceTab, startAssistantConversation])

  return (
    <section
      data-workspace-pane={pane.id}
      data-focused={focused ? "true" : "false"}
      className="workspace-content-pane flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-workspace"
      aria-label={pane.id === "primary" ? "主工作区" : "第二工作区"}
      onPointerDownCapture={() => {
        if (!focused) focusWorkspacePane(pane.id)
      }}
      onFocusCapture={() => {
        if (!focused) focusWorkspacePane(pane.id)
      }}
    >
      <Tabs
        value={pane.activeTabId}
        onValueChange={(value) => {
          if (typeof value === "string") {
            activateWorkspaceTab(pane.id, value)
          }
        }}
        className="flex h-full min-h-0 min-w-0 flex-col gap-0"
      >
        <div
          className={cn(
            "grid h-10 min-h-10 w-full shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center border-b border-[#EEEEEA]",
            !focused && split && "opacity-95",
          )}
          aria-label="案件工作区标签与管理"
        >
          <div className="flex min-w-0 items-center overflow-hidden px-2">
            <div ref={tabAreaRef} className="flex min-w-0 flex-1 items-center overflow-hidden">
              <TabsList
                variant="line"
                className="flex h-10 min-w-0 flex-none items-center justify-start gap-1 rounded-none bg-transparent p-0"
                aria-label="案件工作区标签"
              >
                <SortableContext
                  items={visibleTabs.map((tab) => sortableTabId(pane.id, tab.id))}
                  strategy={horizontalListSortingStrategy}
                >
                  {visibleTabs.map((tab) => (
                    <SortableWorkspaceTab
                      key={tab.id}
                      paneId={pane.id}
                      tab={tab}
                      active={tab.id === pane.activeTabId}
                      width={tabLayout.widths[tab.id] ?? 96}
                      canClose={tab.id === ASSISTANT_TAB_ID || tab.closable || split}
                      onClose={handleCloseWorkspaceTab}
                    />
                  ))}
                </SortableContext>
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
                              onClick={() => activateWorkspaceTab(pane.id, tab.id)}
                            >
                              <WorkspaceTabIcon tab={tab} />
                              {workspaceTabShowsTooltip(tab.id) ? (
                                <TruncatedTextTooltip
                                  text={tab.title}
                                  tooltipText={tab.type === "file" ? tab.path : tab.title}
                                  className="flex-1"
                                  side="left"
                                />
                              ) : (
                                <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                              )}
                            </DropdownMenuItem>
                            {tab.id === ASSISTANT_TAB_ID || tab.closable || split ? (
                              <DropdownMenuItem
                                className="ml-0.5 w-8 shrink-0 justify-center px-0 py-1.5"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  handleCloseWorkspaceTab(pane.id, tab.id)
                                }}
                                aria-label={tab.id === ASSISTANT_TAB_ID
                                  ? "关闭当前 AI 会话并新建会话"
                                  : `关闭 ${tab.title}`}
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
            {!split ? (
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    disabled={splitDisabled}
                    onClick={() => splitWorkspace()}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60 disabled:opacity-40"
                    aria-label={splitDisabled ? "AI 助手不支持分屏" : WORKSPACE_SPLIT_LABEL}
                  >
                    <Columns2 className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {splitDisabled ? "AI 助手不支持分屏，请先选择其他标签" : WORKSPACE_SPLIT_LABEL}
                </TooltipContent>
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
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem
                      disabled={!hasClosableTabs}
                      onClick={() => closeAllWorkspaceTabs(pane.id)}
                    >
                      <X className="size-4" />
                      {split ? "关闭此屏全部" : "关闭全部"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled className="text-xs text-muted-foreground">
                      全局始终保留 AI 助手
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
          {pane.tabs.map((tab) => (
            <div
              key={tab.id}
              ref={(element) => {
                if (element) measurementRefs.current.set(tab.id, element)
                else measurementRefs.current.delete(tab.id)
              }}
              className="flex h-8 min-w-24 max-w-56 items-center gap-1.5 overflow-hidden rounded-lg border border-transparent px-3 text-xs whitespace-nowrap"
            >
              <WorkspaceTabIcon tab={tab} />
              <span>{tab.title}</span>
            </div>
          ))}
        </div>

        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {children(pane.id, pane.activeTabId)}
        </div>
      </Tabs>
    </section>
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
  const panes = useAppStore((state) => state.workspacePanes)
  const focusedPaneId = useAppStore((state) => state.focusedWorkspacePaneId)
  const splitLayout = useAppStore((state) => state.workspaceSplitLayout)
  const moveWorkspaceTab = useAppStore((state) => state.moveWorkspaceTab)
  const setWorkspaceSplitLayout = useAppStore((state) => state.setWorkspaceSplitLayout)
  const [activeDragTab, setActiveDragTab] = useState<ActiveDragTab | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const leftToggleTitle = leftToggleDisabled
    ? "窗口宽度不足，请先放大窗口"
    : leftCollapsed ? "展开菜单" : "折叠菜单"
  const rightToggleTitle = rightToggleDisabled
    ? "窗口宽度不足，请先放大窗口"
    : rightCollapsed ? "展开案件文件" : "折叠案件文件"
  const split = panes.length === 2
  const displayedPanes = getDisplayedWorkspacePanes(panes)

  const draggedPane = activeDragTab
    ? panes.find((pane) => pane.id === activeDragTab.paneId)
    : undefined
  const draggedTab = activeDragTab
    ? draggedPane?.tabs.find((tab) => tab.id === activeDragTab.tabId)
    : undefined

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current as DragTabData | undefined
    if (!data) {
      return
    }
    setActiveDragTab({
      ...data,
      width: event.active.rect.current.initial?.width ?? 96,
    })
  }

  function handleDragCancel(_event: DragCancelEvent) {
    setActiveDragTab(null)
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDragTab(null)
    const activeData = event.active.data.current as DragTabData | undefined
    const overData = event.over?.data.current as DragTabData | undefined
    if (!activeData || !overData) {
      return
    }
    moveWorkspaceTab(
      activeData.paneId,
      overData.paneId,
      activeData.tabId,
      overData.tabId,
    )
  }

  function handleSplitLayoutChanged(
    layout: ResizableLayout,
    meta: { isUserInteraction: boolean },
  ) {
    if (!meta.isUserInteraction) {
      return
    }
    const primary = layout.primary
    const secondary = layout.secondary
    if (typeof primary === "number" && typeof secondary === "number") {
      setWorkspaceSplitLayout({ primary, secondary })
    }
  }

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
                className={workspaceParentTabActionClass(!leftCollapsed)}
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
                className={workspaceParentTabIconActionClass(false)}
                aria-label="切换案件"
              >
                <ArrowLeftRight className="size-4" strokeWidth={1} aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">切换案件</TooltipContent>
          </Tooltip>
          <AssistantConversationActions />
          <Tooltip>
            <TooltipTrigger render={<span className="ml-2 mr-2 inline-flex shrink-0" />}>
              <Button unstyled
                variant="ghost"
                type="button"
                disabled={rightToggleDisabled}
                onClick={onToggleRight}
                className={workspaceParentTabActionClass(!rightCollapsed)}
                aria-label={rightToggleTitle}
              >
                <SidebarToggleIcon side="right" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{rightToggleTitle}</TooltipContent>
          </Tooltip>
        </div>

        <div className="workspace-scrollbars min-h-0 min-w-0 flex-1 overflow-hidden rounded-[14px] bg-workspace">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragCancel={handleDragCancel}
            onDragEnd={handleDragEnd}
          >
            {split ? (
              <ResizablePanelGroup
                id="workspace-content-split"
                orientation="horizontal"
                defaultLayout={{
                  primary: splitLayout?.primary ?? 50,
                  secondary: splitLayout?.secondary ?? 50,
                }}
                resizeTargetMinimumSize={{ fine: 6, coarse: 24 }}
                onLayoutChanged={handleSplitLayoutChanged}
                className="min-w-0 overflow-hidden"
              >
                {displayedPanes.map((pane, index) => (
                  <Fragment key={pane.id}>
                    {index > 0 ? (
                      <ResizableHandle
                        aria-label="调整工作区分屏宽度"
                        className="w-px shrink-0 bg-[#EEEEEA] after:w-2"
                      />
                    ) : null}
                    <ResizablePanel
                      id={pane.id}
                      minSize={WORKSPACE_PANE_MIN_SIZE}
                      className="min-w-0 overflow-hidden"
                    >
                      <WorkspacePane
                        pane={pane}
                        focused={focusedPaneId === pane.id}
                        split
                      >
                        {children}
                      </WorkspacePane>
                    </ResizablePanel>
                  </Fragment>
                ))}
              </ResizablePanelGroup>
            ) : (
              panes[0] ? (
                <WorkspacePane pane={panes[0]} focused split={false}>
                  {children}
                </WorkspacePane>
              ) : null
            )}
            <DragOverlay adjustScale={false} dropAnimation={null}>
              {activeDragTab && draggedTab ? (
                <WorkspaceTabDragOverlay
                  tab={draggedTab}
                  width={activeDragTab.width}
                  active={draggedPane?.activeTabId === draggedTab.id}
                />
              ) : null}
            </DragOverlay>
          </DndContext>
        </div>
      </div>
    </TooltipProvider>
  )
}
