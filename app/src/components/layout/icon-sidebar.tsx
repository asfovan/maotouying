import { useEffect, useState } from "react"
import {
  ArrowLeftRight,
  Bell,
  LayoutDashboard,
  Settings,
  User,
} from "lucide-react"
import { BackgroundTasksIndicator } from "@/components/layout/background-tasks-indicator"
import { WORKSPACE_VIEW_ICONS } from "@/components/layout/workspace-view-icons"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useUnreadAnnouncementCount } from "@/stores/announcement-store"
import { useAuthStore } from "@/stores/auth-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import type { WorkspaceView } from "@/types/workspace"
import { openAssistantWindow } from "@/lib/assistant-window"
import mainLogoUrl from "../../../logo.png"

const NAV_ITEMS: readonly {
  view: WorkspaceView
  icon: typeof LayoutDashboard
  label: string
}[] = [
  { view: "search", icon: WORKSPACE_VIEW_ICONS.search, label: "搜索" },
  { view: "assistant", icon: WORKSPACE_VIEW_ICONS.assistant, label: "AI 助手" },
  { view: "commands", icon: WORKSPACE_VIEW_ICONS.commands, label: "技能中心" },
  { view: "workflows", icon: WORKSPACE_VIEW_ICONS.workflows, label: "工作流" },
  { view: "ocr-cache", icon: WORKSPACE_VIEW_ICONS["ocr-cache"], label: "OCR 预处理" },
]

const ACTIVE_ITEM_CLASS =
  "workspace-menu-item-active bg-selected-surface font-medium text-foreground"
const INACTIVE_ITEM_CLASS =
  "text-muted-foreground hover:bg-surface-hover hover:text-foreground"

interface IconSidebarProps {
  collapsed: boolean
  onSwitchCase: () => void | Promise<void>
}

export function IconSidebar({
  collapsed,
  onSwitchCase,
}: IconSidebarProps) {
  const activeWorkspaceView = useAppStore((state) => {
    const activeTab = state.workspaceTabs.find(
      (tab) => tab.id === state.activeWorkspaceTabId,
    )
    return activeTab?.type === "view" ? activeTab.view : null
  })
  const openWorkspaceView = useAppStore((state) => state.openWorkspaceView)
  const setAccountDialogOpen = useAppStore((state) => state.setAccountDialogOpen)
  const setSettingsDialogOpen = useAppStore((state) => state.setSettingsDialogOpen)
  const unreadAnnouncements = useUnreadAnnouncementCount()
  const authStatus = useAuthStore((state) => state.status)
  const setLoginDialogOpen = useAuthStore((state) => state.setLoginDialogOpen)
  const runningTaskCount = useBackgroundTaskStore((state) =>
    state.tasks.filter((task) => task.status === "running").length,
  )
  const [openTooltipKey, setOpenTooltipKey] = useState<string | null>(null)

  useEffect(() => {
    setOpenTooltipKey(null)
  }, [collapsed])

  function renderItem({
    key,
    label,
    icon: Icon,
    active = false,
    badge,
    onClick,
  }: {
    key: string
    label: string
    icon: typeof LayoutDashboard
    active?: boolean
    badge?: string
    onClick: () => void
  }) {
    return (
      <Tooltip
        key={key}
        disabled={!collapsed}
        open={collapsed && openTooltipKey === key}
        onOpenChange={(open) => {
          if (!collapsed) {
            return
          }
          setOpenTooltipKey((current) =>
            open ? key : current === key ? null : current,
          )
        }}
      >
        <TooltipTrigger
          type="button"
          onClick={onClick}
          className={cn(
            "relative flex h-10 w-full items-center rounded-md transition-[background-color,color,box-shadow]",
            collapsed ? "justify-center px-0" : "gap-2.5 px-3",
            active ? ACTIVE_ITEM_CLASS : INACTIVE_ITEM_CLASS,
          )}
          aria-label={label}
        >
          <Icon className="size-4.5 shrink-0" />
          {!collapsed ? <span className="min-w-0 flex-1 truncate text-left text-sm">{label}</span> : null}
          {badge ? (
            <span
              className={cn(
                "flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none text-primary-foreground",
                collapsed && "absolute right-0.5 top-0.5",
              )}
            >
              {badge}
            </span>
          ) : null}
        </TooltipTrigger>
        {collapsed ? <TooltipContent side="right">{label}</TooltipContent> : null}
      </Tooltip>
    )
  }

  return (
    <TooltipProvider delay={300}>
      <div className="flex h-full min-w-0 flex-col bg-left-sidebar p-1.5">
        <div
          className={cn(
            "mb-1 flex h-10 shrink-0 items-center",
            collapsed ? "justify-center" : "gap-2 px-2",
          )}
        >
          <img
            src={mainLogoUrl}
            alt="猫头鹰 Logo"
            className="size-7 shrink-0 object-contain"
          />
          {!collapsed ? (
            <span className="ml-auto truncate text-right text-xs text-muted-foreground">
              ZhenGuo.ai
            </span>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden">
          {NAV_ITEMS.map(({ view, icon, label }) =>
            renderItem({
              key: view,
              label,
              icon,
              active: view !== "assistant" && activeWorkspaceView === view,
              onClick: view === "assistant"
                ? () => void openAssistantWindow()
                : () => openWorkspaceView(view),
            }),
          )}
        </div>

        {runningTaskCount > 0 ? (
          <div className={cn("flex h-10 shrink-0 items-center", collapsed ? "justify-center" : "px-1")}>
            <BackgroundTasksIndicator />
            {!collapsed ? <span className="ml-1.5 text-sm text-muted-foreground">后台任务</span> : null}
          </div>
        ) : null}

        <div className="flex shrink-0 flex-col gap-1 border-t border-[#E7E4DB] pt-1.5">
          {renderItem({
            key: "notifications",
            label: "公告",
            icon: Bell,
            active: activeWorkspaceView === "notifications",
            badge: unreadAnnouncements > 0
              ? unreadAnnouncements > 99 ? "99+" : String(unreadAnnouncements)
              : undefined,
            onClick: () => openWorkspaceView("notifications"),
          })}
          {renderItem({
            key: "account",
            label: "账户",
            icon: User,
            onClick: () => {
              if (authStatus === "authenticated") {
                setAccountDialogOpen(true)
              } else {
                setLoginDialogOpen(true)
              }
            },
          })}
          {renderItem({
            key: "settings",
            label: "设置",
            icon: Settings,
            onClick: () => setSettingsDialogOpen(true),
          })}
          {renderItem({
            key: "switch-case",
            label: "切换案件",
            icon: ArrowLeftRight,
            onClick: () => void onSwitchCase(),
          })}
        </div>
      </div>
    </TooltipProvider>
  )
}
