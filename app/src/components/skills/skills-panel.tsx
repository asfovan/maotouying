import { useEffect, useRef, useState } from "react"
import { PlusCircle, RefreshCw } from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SkillCard } from "@/components/skills/skill-card"
import { SkillEditorPanel } from "@/components/skills/skill-editor-panel"
import type { ParsedSkill } from "@/lib/skill-parser"
import { getSkillGroups, type SkillGroupLabel } from "@/lib/skills-registry"
import { useAppStore } from "@/stores/app-store"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"

export function SkillsPanel() {
  const activeSkillGroup = useAppStore((state) => state.activeSkillGroup)
  const reloadSkills = useAppStore((state) => state.reloadSkills)
  const skillsVersion = useAppStore((state) => state.skillsVersion)
  const [editorState, setEditorState] = useState<{
    mode: "create" | "edit"
    skill?: ParsedSkill
  } | null>(null)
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

  if (editorState) {
    return (
      <SkillEditorPanel
        mode={editorState.mode}
        initialSkill={editorState.skill}
        onCancel={() => setEditorState(null)}
        onSaved={() => {
          reloadSkills()
          setEditorState(null)
        }}
      />
    )
  }

  return (
    <div ref={scrollAreaRef} className="h-full">
      <ScrollArea className="h-full">
        <div className="flex w-full flex-col gap-8 p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <h2 className="text-3xl font-semibold tracking-tight">技能中心</h2>
              <p className="text-sm text-muted-foreground">
                浏览技能能力与适用场景；运行入口请使用文件树右键菜单。
              </p>
            </div>
            <TooltipProvider delay={0}>
              <div className="flex flex-wrap items-center gap-2">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        aria-label="创建自定义技能"
                        onClick={() => setEditorState({ mode: "create" })}
                      />
                    }
                  >
                    <PlusCircle className="h-4 w-4" />
                  </TooltipTrigger>
                  <TooltipContent>创建自定义技能</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        aria-label="重新加载技能"
                        onClick={reloadSkills}
                      />
                    }
                  >
                    <RefreshCw className="h-4 w-4" />
                  </TooltipTrigger>
                  <TooltipContent>重新加载</TooltipContent>
                </Tooltip>
              </div>
            </TooltipProvider>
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
                    onEdit={(nextSkill) =>
                      setEditorState({
                        mode: "edit",
                        skill: nextSkill,
                      })
                    }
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
