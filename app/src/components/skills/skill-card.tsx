import { useState } from "react"
import { Pencil, Trash2 } from "lucide-react"
import { getUserHome } from "@/commands/system"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Skill } from "@/lib/skill-types"
import { deleteUserSkill } from "@/lib/user-skill-writer"
import { useSkillCatalogStore } from "@/stores/skill-catalog-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

const CONTEXT_LABELS = {
  none: "通用",
  file: "单个文件",
  folder: "文件夹",
} as const

export function SkillCard({
  skill,
  onUse,
  onEdit,
}: {
  skill: Skill
  onUse: (skill: Skill) => void
  onEdit: (skill: Skill) => void
}) {
  const Icon = skill.iconComponent
  const refresh = useSkillCatalogStore((state) => state.refresh)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  async function handleDelete() {
    if (skill.source !== "user") {
      return
    }
    setDeleting(true)
    try {
      const userHome = await getUserHome()
      await deleteUserSkill({
        id: skill.id,
        storageDirectoryName: skill.storageDirectoryName,
        userHome,
        source: skill.source,
      })
      await refresh()
      setDeleteOpen(false)
      showToast("技能已删除", "success")
    } catch (error) {
      showErrorToast(error, { operation: "删除技能" })
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <article className="flex h-[170px] w-full min-w-0 flex-col rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] transition-[border-color,box-shadow] hover:border-[var(--skill-accent)]/25 hover:shadow-[0_8px_24px_rgb(31_38_33_/_7%)]">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
            <Icon className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start gap-3">
              <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-6 text-[var(--skill-foreground)]">
                {skill.name}
              </h3>
              <span className="shrink-0 rounded-lg bg-[var(--skill-muted)] px-2 py-1 text-[9px] leading-4 text-[var(--skill-muted-foreground)]">
                {skill.source === "built-in" ? "内置" : "我的"}
              </span>
            </div>
            <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">
              {skill.description}
            </p>
          </div>
        </div>

        <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--skill-border)] pt-3">
          <p className="min-w-0 truncate text-xs text-[var(--skill-muted-foreground)]">
            {skill.source === "built-in" ? "官方" : "个人"}
            <span className="px-1.5 text-[var(--skill-border-strong)]" aria-hidden="true">·</span>
            {CONTEXT_LABELS[skill.contextType]}
          </p>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {skill.source === "user" ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  type="button"
                  className="h-8 rounded-full px-3 text-xs font-medium text-[var(--skill-foreground)] outline-none transition-colors hover:bg-[var(--skill-muted)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35"
                >
                  管理
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-32">
                  <DropdownMenuItem className="text-xs" onClick={() => onEdit(skill)}>
                    <Pencil className="size-4" aria-hidden="true" />
                    编辑技能
                  </DropdownMenuItem>
                  <DropdownMenuItem className="text-xs" variant="destructive" onClick={() => setDeleteOpen(true)}>
                    <Trash2 className="size-4" aria-hidden="true" />
                    删除技能
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}

            <Button
              type="button"
              className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
              onClick={() => onUse(skill)}
            >
              使用
            </Button>
          </div>
        </div>
      </article>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>删除「{skill.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              该技能会从 `~/.zhenguo/skills/` 中永久删除，此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()} disabled={deleting}>
              {deleting ? "删除中..." : "删除技能"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
