import { Folder, FolderOpen } from "lucide-react"
import { CASE_FOLDER_GUIDE_ORDER, CASE_FOLDER_MAP } from "@/lib/case-folders"

export function CaseFolderGuide() {
  return (
    <section className="rounded-2xl border bg-card p-5 shadow-sm">
      <div className="mb-4">
        <h2 className="text-base font-semibold">目录说明</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          案件目录保持本地可读，导入、编辑和 AI 写回都围绕这些固定目录展开。
        </p>
      </div>

      <div className="space-y-2">
        {CASE_FOLDER_GUIDE_ORDER.map((path) => {
          const folder = CASE_FOLDER_MAP[path]
          const depth = path.split("/").length - 1
          const Icon = depth === 0 ? FolderOpen : Folder
          const editableText = folder.editable ? "（可编辑）" : ""

          return (
            <div
              key={path}
              className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/20 px-3 py-2"
              style={{ marginLeft: depth * 18 }}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="text-sm font-medium">
                  {path}/ {editableText}
                </div>
                <p className="text-sm text-muted-foreground">{folder.description}</p>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
