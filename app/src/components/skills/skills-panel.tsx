import { useEffect, useRef } from "react"
import { RefreshCw } from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SkillCard } from "@/components/skills/skill-card"
import { getSkillGroups, type SkillGroupLabel } from "@/lib/skills-registry"
import { useAppStore } from "@/stores/app-store"
import { Button } from "@/components/ui/button"

export function SkillsPanel() {
  const activeSkillGroup = useAppStore((state) => state.activeSkillGroup)
  const reloadSkills = useAppStore((state) => state.reloadSkills)
  const skillsVersion = useAppStore((state) => state.skillsVersion)
  const scrollAreaRef = useRef<HTMLDivElement | null>(null)
  const sectionRefs = useRef(new Map<SkillGroupLabel, HTMLElement>())
  const skillGroups = getSkillGroups()

  useEffect(() => {
    const viewport = scrollAreaRef.current?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]'
    )
    const section = sectionRefs.current.get(activeSkillGroup)

    if (!viewport || !section) {
      return
    }

    const sectionTop = section.getBoundingClientRect().top
    const viewportTop = viewport.getBoundingClientRect().top
    const top = sectionTop - viewportTop + viewport.scrollTop - 24

    viewport.scrollTo({
      top: Math.max(0, top),
      behavior: "smooth",
    })
  }, [activeSkillGroup, skillsVersion])

  return (
    <div ref={scrollAreaRef} className="h-full">
      <ScrollArea className="h-full">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-8">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <h2 className="text-3xl font-semibold tracking-tight">技能中心</h2>
              <p className="text-sm text-muted-foreground">
                浏览技能能力与适用场景；运行入口请使用文件树右键菜单。
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={reloadSkills}
              aria-label="重新加载技能"
              title="重新加载技能"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>

          {skillGroups.map((group) => (
            <section
              key={group.label}
              ref={(node) => {
                if (node) {
                  sectionRefs.current.set(group.label, node)
                  return
                }

                sectionRefs.current.delete(group.label)
              }}
              className="space-y-4"
              data-skill-group={group.label}
            >
              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-border" />
                <h3 className="text-lg font-semibold text-foreground">{group.label}</h3>
                <div className="h-px flex-1 bg-border" />
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {group.skills.map((skill) => (
                  <SkillCard
                    key={skill.id}
                    skill={skill}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
