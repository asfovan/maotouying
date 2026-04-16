import { FileTree } from "./file-tree"

export function SidebarPanel() {
  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        文件
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <FileTree />
      </div>
    </div>
  )
}
