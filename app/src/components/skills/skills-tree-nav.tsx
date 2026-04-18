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
            <button
              key={group.label}
              type="button"
              onClick={() => setActiveSkillGroup(group.label)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors",
                activeSkillGroup === group.label
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-accent-foreground"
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
            </button>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
