import type { Skill } from "@/lib/skills-registry"
import { SkillContextPicker } from "@/components/skills/skill-context-picker"

interface SkillCardProps {
  skill: Skill
  currentCase: boolean
  selectedPath: string | null
  selectedKind?: "file" | "directory"
  onRun: (skillId: string) => void
}

export function SkillCard({
  skill,
  currentCase,
  selectedPath,
  selectedKind,
  onRun,
}: SkillCardProps) {
  const Icon = skill.iconComponent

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
                    ? "用户"
                    : "案件"}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{skill.description}</p>
          </div>
        </div>
      </div>

      <SkillContextPicker
        skill={skill}
        currentCase={currentCase}
        selectedPath={selectedPath}
        selectedKind={selectedKind}
        onRun={() => onRun(skill.id)}
      />
    </div>
  )
}
