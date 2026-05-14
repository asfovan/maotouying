import {
  ArrowLeftRight,
  Bell,
  Bot,
  FolderOpen,
  LayoutDashboard,
  LineSquiggle,
  PanelLeftClose,
  PanelLeftOpen,
  ScanSearch,
  ScanText,
  Settings,
  Workflow,
} from "lucide-react"
import { BackgroundTasksIndicator } from "@/components/layout/background-tasks-indicator"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { useAppStore } from "@/stores/app-store"
import type { ActiveView } from "@/stores/app-store"
import { useUnreadAnnouncementCount } from "@/stores/announcement-store"

const NAV_ITEMS: {
  view: Exclude<ActiveView, "account" | "settings">
  icon: typeof FolderOpen
  label: string
}[] = [
  { view: "overview", icon: LayoutDashboard, label: "案件总览" },
  { view: "materials", icon: FolderOpen, label: "材料" },
  { view: "search", icon: ScanSearch, label: "搜索" },
  { view: "assistant", icon: Bot, label: "AI 助手" },
  { view: "commands", icon: LineSquiggle, label: "技能" },
  { view: "workflows", icon: Workflow, label: "工作流" },
  { view: "ocr-cache", icon: ScanText, label: "OCR 预处理" },
  { view: "notifications", icon: Bell, label: "通知" },
]

interface IconSidebarProps {
  onSwitchCase: () => void
  onToggleLeftPanel: () => void
}

export function IconSidebar({ onSwitchCase, onToggleLeftPanel }: IconSidebarProps) {
  const activeView = useAppStore((s) => s.activeView)
  const leftPanelCollapsed = useAppStore((s) => s.leftPanelCollapsed)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const unreadAnnouncements = useUnreadAnnouncementCount()

  function handleNavClick(view: Exclude<ActiveView, "account" | "settings">) {
    setActiveView(view)
  }

  return (
    <TooltipProvider delay={300}>
      <div className="flex h-full w-12 flex-col items-center border-r bg-muted/50 py-2">
        <div className="flex flex-1 flex-col items-center gap-1">
          {NAV_ITEMS.map(({ view, icon: Icon, label }) => {
            const showBadge = view === "notifications" && unreadAnnouncements > 0
            const badgeText = unreadAnnouncements > 99 ? "99+" : String(unreadAnnouncements)
            return (
              <Tooltip key={view}>
                <TooltipTrigger
                  onClick={() => handleNavClick(view)}
                  className={`relative flex h-10 w-10 items-center justify-center rounded-md transition-colors ${
                    activeView === view
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
                  }`}
                  aria-label={
                    showBadge ? `${label}（${unreadAnnouncements} 条未读）` : label
                  }
                >
                  <Icon className="h-5 w-5" />
                  {showBadge ? (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none text-primary-foreground">
                      {badgeText}
                    </span>
                  ) : null}
                </TooltipTrigger>
                <TooltipContent side="right">{label}</TooltipContent>
              </Tooltip>
            )
          })}
        </div>
        <div className="flex flex-col items-center gap-1 pb-1">
          <BackgroundTasksIndicator />
          <Tooltip>
            <TooltipTrigger
              onClick={onToggleLeftPanel}
              className={`flex h-10 w-10 items-center justify-center rounded-md transition-colors ${
                leftPanelCollapsed
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
              }`}
            >
              {leftPanelCollapsed ? (
                <PanelLeftOpen className="h-5 w-5" />
              ) : (
                <PanelLeftClose className="h-5 w-5" />
              )}
            </TooltipTrigger>
            <TooltipContent side="right">
              {leftPanelCollapsed ? "显示左侧栏" : "隐藏左侧栏"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              onClick={() => setActiveView("settings")}
              className={`flex h-10 w-10 items-center justify-center rounded-md transition-colors ${
                activeView === "settings"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
              }`}
            >
              <Settings className="h-5 w-5" />
            </TooltipTrigger>
            <TooltipContent side="right">设置</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              onClick={onSwitchCase}
              className="flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/50 hover:text-accent-foreground"
            >
              <ArrowLeftRight className="h-5 w-5" />
            </TooltipTrigger>
            <TooltipContent side="right">切换案件</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  )
}
