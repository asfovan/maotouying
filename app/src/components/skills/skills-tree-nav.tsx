import { FolderOpen, Sparkles } from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { getSkillGroups } from "@/lib/skills-registry"
import { useRunSkill } from "@/hooks/use-run-skill"

export function SkillsTreeNav() {
  const { runSkill } = useRunSkill()

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-full flex-col">
        <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          技能
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 p-3">
            {getSkillGroups().map((group) => (
              <div key={group.label} className="space-y-1">
                <div className="flex items-center gap-2 px-2 py-1 text-sm font-medium text-foreground">
                  <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span>{group.label}</span>
                </div>
                <div className="space-y-1">
                  {group.skills.map((skill) => (
                    <Tooltip key={skill.id}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => {
                            void runSkill(skill.id)
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-8 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          <Sparkles className="h-3.5 w-3.5 shrink-0" />
                          <span>{skill.name}</span>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right">{skill.description}</TooltipContent>
                    </Tooltip>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>
      </div>
    </TooltipProvider>
  )
}
