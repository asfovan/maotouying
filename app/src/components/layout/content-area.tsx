import { CircleAlert } from "lucide-react"
import { getCaseFolderSelectionMessage, matchCaseFolderInfo } from "@/lib/case-folders"
import { relativePath } from "@/lib/path-utils"
import { MarkdownEditor } from "@/components/editor/markdown-editor"
import { DraftEditor } from "@/components/draft/draft-editor"
import { useAppStore } from "@/stores/app-store"
import { ChatPanel } from "@/components/chat/chat-panel"
import { CaseOverview } from "@/components/case/case-overview"
import { SkillsPanel } from "@/components/skills/skills-panel"
import { PreviewPanel } from "@/components/layout/preview-panel"
import { EvidencePanel } from "@/components/evidence/evidence-panel"
import { TimelinePanel } from "@/components/timeline/timeline-panel"
import { TemplatesPanel } from "@/components/templates/templates-panel"
import { SettingsView } from "@/components/settings/settings-view"
import type { FileNode } from "@/types/case"

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node
    }

    if (node.children?.length) {
      const nested = findNodeByPath(node.children, targetPath)
      if (nested) {
        return nested
      }
    }
  }

  return null
}

export function ContentArea() {
  const activeView = useAppStore((s) => s.activeView)
  const currentCase = useAppStore((s) => s.currentCase)
  const selectedFile = useAppStore((s) => s.selectedFile)
  const fileTree = useAppStore((s) => s.fileTree)
  const settingsSection = useAppStore((s) => s.settingsSection)

  const relativeSelectedPath =
    currentCase && selectedFile ? relativePath(currentCase.path, selectedFile) : null
  const matchedFolder = matchCaseFolderInfo(relativeSelectedPath)
  const selectedDirectoryMessage = getCaseFolderSelectionMessage(relativeSelectedPath)
  const selectedNode = selectedFile ? findNodeByPath(fileTree, selectedFile) : null
  const selectedDirectory = Boolean(selectedNode?.is_dir)
  const isEditableTextFile =
    Boolean(relativeSelectedPath) &&
    !selectedDirectory &&
    Boolean(matchedFolder?.editable) &&
    /\.(md|txt)$/i.test(selectedFile ?? "")

  switch (activeView) {
    case "overview":
      return <CaseOverview />
    case "materials":
      return selectedFile ? (
        selectedDirectory ? (
          <div className="flex h-full items-center justify-center p-8">
            <div className="max-w-md space-y-3 text-center">
              <h2 className="text-xl font-semibold">已选文件夹</h2>
              {selectedDirectoryMessage ? (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">
                    {selectedDirectoryMessage.description}
                  </p>
                  {selectedDirectoryMessage.notice ? (
                    <div className="flex items-center justify-center gap-1.5 text-sm text-zinc-600 dark:text-zinc-400">
                      <CircleAlert className="h-4 w-4 shrink-0" />
                      <span>{selectedDirectoryMessage.notice}</span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  当前选中的是文件夹，请切换到技能视图运行目录技能，或选择具体文件进行预览。
                </p>
              )}
            </div>
          </div>
        ) : isEditableTextFile && matchedFolder?.relativePath === "drafts" ? (
          <DraftEditor filePath={selectedFile} />
        ) : isEditableTextFile ? (
          <MarkdownEditor filePath={selectedFile} />
        ) : (
          <PreviewPanel />
        )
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
      return <SkillsPanel />
    case "evidence":
      return <EvidencePanel />
    case "timeline":
      return <TimelinePanel />
    case "templates":
      return <TemplatesPanel />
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
