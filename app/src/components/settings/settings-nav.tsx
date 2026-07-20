import { Button } from "@/components/ui/button"
import { Bot, Info, Settings2, ShieldCheck } from "lucide-react"
import { useAppStore } from "@/stores/app-store"

export function SettingsNav() {
  const settingsSection = useAppStore((s) => s.settingsSection)
  const setSettingsSection = useAppStore((s) => s.setSettingsSection)

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        设置
      </div>
      <div className="space-y-4 p-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 px-2 py-1 text-sm font-medium text-foreground">
            <Settings2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>系统设置</span>
          </div>
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => setSettingsSection("llm")}
            className={`flex w-full items-center gap-2 rounded-md px-8 py-1.5 text-sm transition-[background-color,color,transform,box-shadow] ${
              settingsSection === "llm"
                ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            }`}
          >
            <Bot className="h-3.5 w-3.5 shrink-0" />
            <span>LLM 设置</span>
          </Button>
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => setSettingsSection("permissions")}
            className={`flex w-full items-center gap-2 rounded-md px-8 py-1.5 text-sm transition-[background-color,color,transform,box-shadow] ${
              settingsSection === "permissions"
                ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>权限管理</span>
          </Button>
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => setSettingsSection("about")}
            className={`flex w-full items-center gap-2 rounded-md px-8 py-1.5 text-sm transition-[background-color,color,transform,box-shadow] ${
              settingsSection === "about"
                ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            }`}
          >
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>关于与更新</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
