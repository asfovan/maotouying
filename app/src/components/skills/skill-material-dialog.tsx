import { useEffect, useMemo, useState } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  Loader2,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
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
import { ScrollArea } from "@/components/ui/scroll-area"
import { findNodeByPath, useRunSkill } from "@/hooks/use-run-skill"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import type { Skill } from "@/lib/skill-types"
import type { FileNode } from "@/types/case"
import type { FolderSkillExecutionPlan } from "@/lib/folder-skill-types"
import { FolderSkillPlanSummary } from "@/components/skills/folder-skill-plan-summary"
import { filterSkillMaterialTree } from "@/components/skills/skill-material-tree"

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
  const hasChildren = node.is_dir && Boolean(node.children?.length)

  return (
    <div>
      <div
        className={cn(
          "group flex min-w-0 items-center rounded-xl transition-colors hover:bg-[#E2E2DD] dark:hover:bg-[var(--skill-muted-hover)]",
          selected && "bg-[#DCDCD6] dark:bg-[var(--skill-muted-hover)]",
        )}
        style={{ paddingLeft: 6 + depth * 16 }}
      >
        {hasChildren ? (
          <Button
            unstyled
            type="button"
            variant="ghost"
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--skill-muted-foreground)] group-hover:text-[var(--skill-foreground)]"
            aria-label={expanded ? `收起 ${node.name}` : `展开 ${node.name}`}
            tooltip={expanded ? `收起 ${node.name}` : `展开 ${node.name}`}
            tooltipSide="right"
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
            "flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-2 text-left text-sm",
            selectable
              ? "text-[var(--skill-foreground)]"
              : "cursor-default text-[var(--skill-muted-foreground)]",
          )}
          aria-pressed={selectable ? selected : undefined}
        >
          {node.is_dir ? (
            <Folder className={cn(
              "size-4 shrink-0 text-[var(--skill-muted-foreground)]",
              selected && "text-[var(--skill-accent)]",
            )} />
          ) : (
            <FileTypeIcon filePath={node.path} />
          )}
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          {selected ? <Check className="size-4 shrink-0 text-[var(--skill-accent)]" aria-hidden="true" /> : null}
        </Button>
      </div>

      {hasChildren && expanded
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
  const requiredKind = skill?.contextType === "file" ? "file" : "directory"
  const visibleFileTree = useMemo(
    () => filterSkillMaterialTree(fileTree, requiredKind),
    [fileTree, requiredKind],
  )

  if (!skill || skill.contextType === "none") {
    return null
  }
  const SkillIcon = skill.iconComponent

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
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!running) onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        size="lg"
        showCloseButton={!running}
        className={cn(
          "skills-reference-surface gap-0 overflow-hidden rounded-[22px] bg-[var(--skill-canvas)] p-0 text-[var(--skill-foreground)] shadow-[0_24px_70px_rgb(37_38_34/18%)] ring-1 ring-[var(--skill-border)]",
          !pendingPlan && "h-[min(680px,calc(100dvh-2rem))]",
        )}
      >
        <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-14 sm:px-6 sm:py-5">
          <div className="flex items-start gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <SkillIcon className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="text-lg leading-6 font-semibold">
                  {pendingPlan ? `确认「${skill.name}」的处理范围` : `使用「${skill.name}」`}
                </DialogTitle>
                <Badge variant="muted" size="xs">{requiredKind === "file" ? "单个文件" : "文件夹"}</Badge>
              </div>
              <DialogDescription className="mt-1.5 max-w-lg text-xs leading-5 text-[var(--skill-muted-foreground)]">
                {pendingPlan
                  ? `已完成目录预检，请确认处理方式与覆盖范围。目标：${selectedNode?.name ?? "所选文件夹"}`
                  : requiredKind === "file"
                    ? "从当前案件中选择一个文件，技能只会围绕该文件运行。"
                    : "从当前案件中选择一个文件夹，技能会处理该目录及其下级内容。"}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className={pendingPlan ? "p-5 sm:p-6" : "flex min-h-0 flex-col gap-3 px-5 py-5 sm:px-6"}>
          {pendingPlan ? (
            <FolderSkillPlanSummary plan={pendingPlan} />
          ) : visibleFileTree.length > 0 ? (
            <>
              <div className="flex min-w-0 items-center gap-2 px-0.5 text-xs">
                <span className="shrink-0 text-[var(--skill-muted-foreground)]">当前选择：</span>
                <span className={cn(
                  "min-w-0 flex-1 truncate font-semibold",
                  selectedNode ? "text-[var(--skill-foreground)]" : "text-[var(--skill-placeholder)]",
                )}>
                  {selectedNode?.name ?? (requiredKind === "file" ? "尚未选择文件" : "尚未选择文件夹")}
                </span>
              </div>

              <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-[#EEEEEA] dark:bg-[var(--skill-muted)]">
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#DEDED8] px-3.5 py-2.5 dark:border-[var(--skill-border)]">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Folder className="size-3.5 text-[var(--skill-accent)]" aria-hidden="true" />
                    {requiredKind === "file" ? "案件文件" : "案件文件夹"}
                  </div>
                  <span className="text-[11px] text-[var(--skill-muted-foreground)]">点击条目进行选择</span>
                </div>
                <ScrollArea className="min-h-0 flex-1">
                  <div className="space-y-0.5 p-2 pr-3">
                    {visibleFileTree.map((node) => (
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
                </ScrollArea>
              </section>
            </>
          ) : (
            <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 rounded-[18px] bg-[#EEEEEA] px-6 text-center text-[var(--skill-muted-foreground)] dark:bg-[var(--skill-muted)]">
              {requiredKind === "file"
                ? <File className="size-7" aria-hidden="true" />
                : <Folder className="size-7" aria-hidden="true" />}
              <div>
                <p className="text-sm font-medium text-[var(--skill-foreground)]">{requiredKind === "file" ? "没有可选文件" : "没有可选文件夹"}</p>
                <p className="mt-1 text-xs">请先向当前案件中添加对应材料。</p>
              </div>
            </div>
          )}
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-none border-[var(--skill-border)] bg-[#FAF9F5] px-5 py-3.5 sm:px-6 dark:bg-[var(--skill-canvas)]">
          {pendingPlan ? (
            <>
              <Button type="button" variant="ghost" size="sm" className="rounded-full px-4" onClick={() => onOpenChange(false)} disabled={running}>
                取消
              </Button>
              <Button type="button" variant="outline" size="sm" className="rounded-full border-[var(--skill-border)] bg-transparent px-4 shadow-none" onClick={() => setPendingPlan(null)} disabled={running}>
                返回重选
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" size="sm" className="rounded-full border-[var(--skill-border)] bg-transparent px-4 shadow-none" onClick={() => onOpenChange(false)} disabled={running}>
              取消
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            className="min-w-28 rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
            onClick={() => void handleRun()}
            disabled={!selectedNode || running}
          >
            {running ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            {running
              ? pendingPlan ? "正在确认" : "正在预检"
              : pendingPlan ? "确认并运行" : "运行技能"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
