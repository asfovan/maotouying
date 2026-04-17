import { useAppStore } from "@/stores/app-store"
import { CommandsTreeNav } from "@/components/commands/commands-tree-nav"
import { SettingsNav } from "@/components/settings/settings-nav"
import { FileTree } from "./file-tree"

export function SidebarPanel() {
  const activeView = useAppStore((s) => s.activeView)
  const currentCase = useAppStore((s) => s.currentCase)

  if (activeView === "materials") {
    return (
      <div className="flex h-full flex-col">
        <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          案件材料
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <FileTree />
        </div>
      </div>
    )
  }

  if (activeView === "commands") {
    return <CommandsTreeNav />
  }

  if (activeView === "settings") {
    return <SettingsNav />
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        案件信息
      </div>
      <div className="space-y-3 p-4 text-sm">
        <div>
          <div className="text-xs text-muted-foreground">案件名称</div>
          <div className="mt-1 font-medium text-foreground">
            {currentCase?.name ?? "未打开案件"}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">案号</div>
          <div className="mt-1 text-foreground">{currentCase?.caseNumber ?? "未填写"}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">案由</div>
          <div className="mt-1 text-foreground">{currentCase?.caseType ?? "未填写"}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">创建时间</div>
          <div className="mt-1 text-foreground">{currentCase?.createdAt ?? "未知"}</div>
        </div>
      </div>
    </div>
  )
}
