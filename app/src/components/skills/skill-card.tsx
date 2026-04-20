import { useState } from "react"
import { Pencil, Trash2 } from "lucide-react"
import { getUserHome } from "@/commands/system"
import { Button } from "@/components/ui/button"
import type { ParsedSkill } from "@/lib/skill-parser"
import type { Skill } from "@/lib/skills-registry"
import { deleteUserSkill } from "@/lib/user-skill-writer"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"

interface SkillCardProps {
  skill: Skill
  onEdit?: (skill: ParsedSkill) => void
}

export function SkillCard({ skill, onEdit }: SkillCardProps) {
  const Icon = skill.iconComponent
  const reloadSkills = useAppStore((state) => state.reloadSkills)
  const [deleting, setDeleting] = useState(false)

  async function handleDelete() {
    if (!window.confirm(`删除「${skill.name}」技能？删除后无法恢复。`)) {
      return
    }

    setDeleting(true)

    try {
      const userHome = await getUserHome()
      await deleteUserSkill({
        id: skill.id,
        userHome,
      })
      showToast("技能已删除", "success")
      reloadSkills()
    } catch (error) {
      showToast(`删除技能失败：${error instanceof Error ? error.message : String(error)}`, "error")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="space-y-3 px-4 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="rounded-xl bg-primary/10 p-2 text-primary">
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-foreground">{skill.name}</h3>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                {skill.source === "built-in"
                  ? "内置"
                  : skill.source === "user"
                    ? "自定义"
                    : "案件"}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{skill.description}</p>
          </div>
        </div>
      </div>

      {skill.source === "user" ? (
        <div className="flex items-center justify-end gap-2 border-t bg-muted/30 px-4 py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onEdit?.(skill as ParsedSkill)}
          >
            <Pencil className="mr-1.5 h-3.5 w-3.5" />
            编辑
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void handleDelete()} disabled={deleting}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            删除
          </Button>
        </div>
      ) : null}
    </div>
  )
}
