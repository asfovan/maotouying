import { useEffect, useMemo, useState } from "react"
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  File,
  Folder,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import {
  buildFolderSkillWarningMessage,
  findNodeByPath,
  useRunSkill,
} from "@/hooks/use-run-skill"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import type { Skill } from "@/lib/skill-types"
import type { FileNode } from "@/types/case"
import type { FolderSkillExecutionPlan } from "@/lib/folder-skill-types"

function MaterialTreeNode({
  node,
  depth,
  requiredKind,
  selectedPath,
  onSelect,
}: {
  node: FileNode
  depth: number
  requiredKind: "file" | "directory"
  selectedPath: string | null
  onSelect: (node: FileNode) => void
}) {
  const [expanded, setExpanded] = useState(depth === 0)
  const kind = node.is_dir ? "directory" : "file"
  const selectable = kind === requiredKind
  const selected = node.path === selectedPath

  return (
    <div>
      <div
        className={cn(
          "flex min-w-0 items-center rounded-lg border border-transparent",
          selected && "border-border bg-selected-surface shadow-[0_1px_2px_rgb(37_38_34_/_10%)]",
        )}
        style={{ paddingLeft: 6 + depth * 16 }}
      >
        {node.is_dir ? (
          <Button
            unstyled
            type="button"
            variant="ghost"
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            aria-label={expanded ? `收起 ${node.name}` : `展开 ${node.name}`}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </Button>
        ) : (
          <span className="w-8 shrink-0" />
        )}

        <Button
          unstyled
          type="button"
          variant="ghost"
          disabled={!selectable}
          onClick={() => onSelect(node)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left text-sm",
            selectable
              ? "text-foreground hover:bg-surface-hover"
              : "cursor-default text-muted-foreground",
          )}
          aria-pressed={selectable ? selected : undefined}
        >
          {node.is_dir ? (
            <Folder className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <FileTypeIcon filePath={node.path} />
          )}
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          {selectable ? (
            <span
              className={cn(
                "size-3.5 shrink-0 rounded-full border",
                selected ? "border-primary bg-primary shadow-[inset_0_0_0_3px_white]" : "border-border",
              )}
              aria-hidden="true"
            />
          ) : null}
        </Button>
      </div>

      {node.is_dir && expanded
        ? node.children?.map((child) => (
            <MaterialTreeNode
              key={child.path}
              node={child}
              depth={depth + 1}
              requiredKind={requiredKind}
              selectedPath={selectedPath}
              onSelect={onSelect}
            />
          ))
        : null}
    </div>
  )
}

export function SkillMaterialDialog({
  skill,
  open,
  onOpenChange,
}: {
  skill: Skill | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const fileTree = useAppStore((state) => state.fileTree)
  const { runSkill } = useRunSkill()
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [pendingPlan, setPendingPlan] = useState<FolderSkillExecutionPlan | null>(null)

  useEffect(() => {
    if (open) {
      setSelectedPath(null)
      setRunning(false)
      setPendingPlan(null)
    }
  }, [open, skill?.id])

  const selectedNode = useMemo(
    () => selectedPath ? findNodeByPath(fileTree, selectedPath) : null,
    [fileTree, selectedPath],
  )
  if (!skill || skill.contextType === "none") {
    return null
  }

  const requiredKind = skill.contextType === "file" ? "file" : "directory"

  async function handleRun() {
    if (!selectedNode || !skill) {
      return
    }
    setRunning(true)
    try {
      const result = await runSkill(skill.id, {
        target: {
          path: selectedNode.path,
          kind: selectedNode.is_dir ? "directory" : "file",
        },
        ...(pendingPlan
          ? {
              confirmedPlan: pendingPlan,
              confirmedPlanId: pendingPlan.planId,
            }
          : {}),
      })
      if (result.status === "started") {
        onOpenChange(false)
      } else if (result.status === "requires-confirmation") {
        setPendingPlan(result.plan)
      }
    } finally {
      setRunning(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="h-[min(720px,calc(100dvh-2rem))]">
        <DialogHeader>
          <DialogTitle>选择要用于「{skill.name}」的材料</DialogTitle>
          <DialogDescription>
            {requiredKind === "file" ? "请选择一个案件文件。" : "请选择一个案件文件夹。"}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="rounded-xl border bg-background p-2">
          {fileTree.length > 0 ? (
            <div className="space-y-0.5 py-1">
              {fileTree.map((node) => (
                <MaterialTreeNode
                  key={node.path}
                  node={node}
                  depth={0}
                  requiredKind={requiredKind}
                  selectedPath={selectedPath}
                  onSelect={(nextNode) => {
                    setSelectedPath(nextNode.path)
                    setPendingPlan(null)
                  }}
                />
              ))}
            </div>
          ) : (
            <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
              <File className="size-8" aria-hidden="true" />
              <p>当前案件还没有可选材料。</p>
            </div>
          )}
        </DialogBody>

        {pendingPlan ? (
          <div className="flex shrink-0 gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="whitespace-pre-line">{buildFolderSkillWarningMessage(pendingPlan)}</p>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={running}>
            取消
          </Button>
          <Button
            type="button"
            onClick={() => void handleRun()}
            disabled={!selectedNode || running}
          >
            {running
              ? pendingPlan ? "正在确认范围..." : "正在预检材料..."
              : pendingPlan ? "确认并运行" : "运行技能"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
