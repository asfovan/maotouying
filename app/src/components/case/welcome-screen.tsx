import { useEffect, useState } from "react"
import { Clock, FolderOpen, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getRecentCases, removeFromRecentCases } from "@/lib/project-store"
import type { Case } from "@/types/case"

interface WelcomeScreenProps {
  onCreateCase: () => void
  onOpenCase: () => void
  onSelectCase: (targetCase: Case) => void
}

export function WelcomeScreen({
  onCreateCase,
  onOpenCase,
  onSelectCase,
}: WelcomeScreenProps) {
  const [recentCases, setRecentCases] = useState<Case[]>([])

  useEffect(() => {
    getRecentCases().then(setRecentCases).catch(() => {})
  }, [])

  async function handleRemoveRecent(event: React.MouseEvent, path: string) {
    event.stopPropagation()
    await removeFromRecentCases(path)
    const updated = await getRecentCases()
    setRecentCases(updated)
  }

  return (
    <div className="flex h-full items-center justify-center bg-background">
      <div className="flex w-full max-w-3xl flex-col items-center gap-8 px-4">
        <div className="text-center">
          <h1 className="text-3xl font-bold">猫头鹰</h1>
          <p className="mt-2 text-muted-foreground">
            面向法律从业者的本地优先 AI 工作台
          </p>
        </div>

        <div className="flex gap-3">
          <Button onClick={onCreateCase}>
            <Plus className="mr-2 h-4 w-4" />
            新建案件
          </Button>
          <Button variant="outline" onClick={onOpenCase}>
            <FolderOpen className="mr-2 h-4 w-4" />
            打开案件
          </Button>
        </div>

        <div className="w-full max-w-2xl rounded-md border border-dashed bg-muted/30 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
          <p>
            在猫头鹰中,一个<span className="font-medium text-foreground">案件</span>就是本地磁盘上的一个文件夹,内含{" "}
            <code className="rounded bg-muted px-1 py-0.5">materials/</code>、
            <code className="rounded bg-muted px-1 py-0.5">evidence/</code>、
            <code className="rounded bg-muted px-1 py-0.5">drafts/</code>、
            <code className="rounded bg-muted px-1 py-0.5">notes/</code>、
            <code className="rounded bg-muted px-1 py-0.5">exports/</code> 等子目录。
          </p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5">
            <li>
              <span className="font-medium text-foreground">新建案件</span>:选择一个位置,自动创建案件文件夹与全部子目录。
            </li>
            <li>
              <span className="font-medium text-foreground">打开案件</span>:选择一个已存在的案件文件夹,加载到工作区。
            </li>
          </ul>
        </div>

        {recentCases.length > 0 && (
          <div className="w-full max-w-2xl">
            <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              最近案件
            </div>
            <div className="rounded-lg border">
              {recentCases.map((targetCase) => (
                <button
                  key={targetCase.path}
                  onClick={() => onSelectCase(targetCase)}
                  className="group flex w-full items-center justify-between border-b px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-accent"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{targetCase.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {targetCase.path}
                    </div>
                  </div>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={(event) => handleRemoveRecent(event, targetCase.path)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        void handleRemoveRecent(
                          event as unknown as React.MouseEvent,
                          targetCase.path,
                        )
                      }
                    }}
                    className="ml-2 shrink-0 rounded p-1 opacity-0 transition-opacity hover:bg-destructive/10 group-hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5 text-muted-foreground" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
