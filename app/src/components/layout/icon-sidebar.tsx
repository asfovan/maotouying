import {
  ArrowLeftRight,
  BriefcaseBusiness,
  FileSearch,
  FolderOpen,
  LayoutDashboard,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  ScanText,
  Search,
  Settings,
  ShieldCheck,
  Terminal,
  Timer,
} from "lucide-react"
import { BackgroundTasksIndicator } from "@/components/layout/background-tasks-indicator"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { useAppStore } from "@/stores/app-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"
import type { ActiveView } from "@/stores/app-store"

const NAV_ITEMS: {
  view: Exclude<ActiveView, "settings">
  icon: typeof FolderOpen
  label: string
}[] = [
  { view: "overview", icon: LayoutDashboard, label: "案件总览" },
  { view: "materials", icon: FolderOpen, label: "材料" },
  { view: "search", icon: Search, label: "搜索" },
  { view: "assistant", icon: MessageSquare, label: "AI 助手" },
  { view: "commands", icon: Terminal, label: "技能" },
  { view: "evidence", icon: BriefcaseBusiness, label: "证据册" },
  { view: "timeline", icon: Timer, label: "时间线" },
  { view: "ocr-cache", icon: ScanText, label: "OCR 预处理" },
  { view: "contract-review", icon: FileSearch, label: "合同审查" },
  { view: "document-desensitization", icon: ShieldCheck, label: "文档脱敏" },
]

interface IconSidebarProps {
  onSwitchCase: () => void
  onToggleLeftPanel: () => void
}

export function IconSidebar({ onSwitchCase, onToggleLeftPanel }: IconSidebarProps) {
  const activeView = useAppStore((s) => s.activeView)
  const leftPanelCollapsed = useAppStore((s) => s.leftPanelCollapsed)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setDocumentDesensitizationFile = useAppStore((s) => s.setDocumentDesensitizationFile)

  function handleNavClick(view: Exclude<ActiveView, "settings">) {
    if (view === "document-desensitization") {
      const documentDesensitizationState = useDocumentDesensitizationStore.getState()
      const appState = useAppStore.getState()
      const shouldPreserveExecution =
        appState.documentDesensitizationRunPending
        || Boolean(appState.documentDesensitizationFile)
        || isDocumentDesensitizingPhase(documentDesensitizationState.phase)
        || documentDesensitizationState.phase === "done"
        || documentDesensitizationState.phase === "error"

      if (!shouldPreserveExecution) {
        setDocumentDesensitizationFile(null)
        documentDesensitizationState.resetToConfig()
      }
    }

    setActiveView(view)
  }

  return (
    <TooltipProvider delay={300}>
      <div className="flex h-full w-12 flex-col items-center border-r bg-muted/50 py-2">
        <div className="mb-2 flex items-center justify-center">
          <div
            aria-label="榛果"
            className="flex h-8 w-8 items-center justify-center rounded-[22%] bg-[linear-gradient(145deg,#7c4a1d,#d39a52)] text-sm font-semibold text-white shadow-sm"
            title="榛果"
          >
            榛
          </div>
        </div>
        <div className="flex flex-1 flex-col items-center gap-1">
          {NAV_ITEMS.map(({ view, icon: Icon, label }) => (
            <Tooltip key={view}>
              <TooltipTrigger
                onClick={() => handleNavClick(view)}
                className={`relative flex h-10 w-10 items-center justify-center rounded-md transition-colors ${
                  activeView === view
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
                }`}
              >
                <Icon className="h-5 w-5" />
              </TooltipTrigger>
              <TooltipContent side="right">{label}</TooltipContent>
            </Tooltip>
          ))}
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
