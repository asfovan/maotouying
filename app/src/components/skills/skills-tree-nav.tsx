import { Button } from "@/components/ui/button"
import { FolderOpen } from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { getSkillGroups } from "@/lib/skills-registry"
import { useAppStore } from "@/stores/app-store"
import { cn } from "@/lib/utils"

export function SkillsTreeNav() {
  const activeSkillGroup = useAppStore((state) => state.activeSkillGroup)
  const setActiveSkillGroup = useAppStore((state) => state.setActiveSkillGroup)

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        技能
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-2 p-3">
          {getSkillGroups().map((group) => (
            <Button unstyled
              variant="ghost"
              key={group.label}
              type="button"
              onClick={() => setActiveSkillGroup(group.label)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-[background-color,color,transform,box-shadow]",
                activeSkillGroup === group.label
                  ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                  : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              )}
              aria-current={activeSkillGroup === group.label ? "true" : undefined}
            >
              <FolderOpen
                className={cn(
                  "h-4 w-4 shrink-0",
                  activeSkillGroup === group.label ? "text-accent-foreground" : "text-muted-foreground"
                )}
              />
              <span className="font-medium">{group.label}</span>
            </Button>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
