import { useAppStore } from "@/stores/app-store"
import { SettingsView } from "@/components/settings/settings-view"

export function ContentArea() {
  const activeView = useAppStore((s) => s.activeView)
  const workspace = useAppStore((s) => s.workspace)
  const selectedFile = useAppStore((s) => s.selectedFile)

  switch (activeView) {
    case "settings":
      return <SettingsView />
    default:
      return (
        <div className="flex h-full items-center justify-center p-8">
          <div className="max-w-md space-y-3 text-center">
            <h2 className="text-xl font-semibold">工作区骨架已就绪</h2>
            <p className="text-sm text-muted-foreground">
              {workspace
                ? `当前工作区：${workspace.name}`
                : "请先打开一个工作区。"}
            </p>
            <p className="text-sm text-muted-foreground">
              {selectedFile
                ? "已在右侧预览所选文件，下方聊天面板可继续与 AI 助手对话。"
                : "从左侧选择文件后，右侧会显示预览内容。"}
            </p>
          </div>
        </div>
      )
  }
}
