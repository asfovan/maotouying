import { useAppStore } from "@/stores/app-store"
import { ChatPanel } from "@/components/chat/chat-panel"
import { CaseOverview } from "@/components/case/case-overview"
import { CommandsPlaceholder } from "@/components/commands/commands-placeholder"
import { PreviewPanel } from "@/components/layout/preview-panel"
import { SettingsView } from "@/components/settings/settings-view"

export function ContentArea() {
  const activeView = useAppStore((s) => s.activeView)
  const selectedFile = useAppStore((s) => s.selectedFile)
  const settingsSection = useAppStore((s) => s.settingsSection)

  switch (activeView) {
    case "overview":
      return <CaseOverview />
    case "materials":
      return selectedFile ? (
        <PreviewPanel />
      ) : (
        <div className="flex h-full items-center justify-center p-8">
          <div className="max-w-md space-y-3 text-center">
            <h2 className="text-xl font-semibold">材料预览区</h2>
            <p className="text-sm text-muted-foreground">
              从左侧选择文件查看预览。
            </p>
          </div>
        </div>
      )
    case "assistant":
      return <ChatPanel />
    case "commands":
      return <CommandsPlaceholder />
    case "settings":
      switch (settingsSection) {
        case "llm":
          return <SettingsView />
        default:
          return null
      }
    default:
      return null
  }
}
