import { FolderOpen, Terminal } from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"

const COMMAND_GROUPS = [
  {
    label: "文档管理",
    items: ["总结当前文件", "总结当前文件夹", "起草文书"],
  },
  {
    label: "证据与事实（占位）",
    items: ["生成事实时间线", "生成证据目录"],
  },
  {
    label: "合同与风险（占位）",
    items: ["合同审查"],
  },
]

export function CommandsTreeNav() {
  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        命令
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 p-3">
          {COMMAND_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="flex items-center gap-2 px-2 py-1 text-sm font-medium text-foreground">
                <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>{group.label}</span>
              </div>
              <div className="space-y-1">
                {group.items.map((item) => (
                  <div
                    key={item}
                    className="flex items-center gap-2 rounded-md px-8 py-1.5 text-sm text-muted-foreground/80"
                  >
                    <Terminal className="h-3.5 w-3.5 shrink-0" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
