import { useEffect, useMemo, useState } from "react"
import {
  CircleAlert,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react"
import { SkillCard } from "@/components/skills/skill-card"
import { SkillEditorPanel } from "@/components/skills/skill-editor-panel"
import { SkillMaterialDialog } from "@/components/skills/skill-material-dialog"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useRunSkill } from "@/hooks/use-run-skill"
import { filterSkills } from "@/lib/skills-registry"
import type { Skill, SkillContextType } from "@/lib/skill-types"
import { useSkillCatalogStore } from "@/stores/skill-catalog-store"

type SkillScope = "all" | "mine"

export function SkillsPanel() {
  const skills = useSkillCatalogStore((state) => state.skills)
  const userSkills = useSkillCatalogStore((state) => state.userSkills)
  const status = useSkillCatalogStore((state) => state.status)
  const errors = useSkillCatalogStore((state) => state.errors)
  const editorSession = useSkillCatalogStore((state) => state.editorSession)
  const refresh = useSkillCatalogStore((state) => state.refresh)
  const startCreate = useSkillCatalogStore((state) => state.startCreate)
  const startEdit = useSkillCatalogStore((state) => state.startEdit)
  const { runSkill } = useRunSkill()
  const [scope, setScope] = useState<SkillScope>("all")
  const [group, setGroup] = useState("all")
  const [contextType, setContextType] = useState<SkillContextType | "all">("all")
  const [materialSkill, setMaterialSkill] = useState<Skill | null>(null)

  const scopedSkills = scope === "mine" ? userSkills : skills
  const groupOptions = useMemo(
    () => [...new Set(scopedSkills.map((skill) => skill.group))].sort((a, b) => a.localeCompare(b, "zh-CN")),
    [scopedSkills],
  )
  const visibleSkills = useMemo(
    () => filterSkills(scopedSkills, { group, contextType }),
    [contextType, group, scopedSkills],
  )

  useEffect(() => {
    if (group !== "all" && !groupOptions.includes(group)) {
      setGroup("all")
    }
  }, [group, groupOptions])

  if (editorSession) {
    return <SkillEditorPanel />
  }

  function handleUse(skill: Skill) {
    if (skill.contextType === "none") {
      void runSkill(skill.id)
      return
    }
    setMaterialSkill(skill)
  }

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 min-w-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[2040px] flex-col px-4 pt-2.5 pb-5 sm:px-6 lg:px-8">
        <div className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-1.5 md:flex-row md:items-center md:justify-between">
          <Tabs
            value={scope}
            className="gap-0"
            onValueChange={(value) => {
              if (value === "all" || value === "mine") {
                setScope(value)
                setGroup("all")
              }
            }}
          >
            <TabsList className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5">
              <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              <TabsTrigger
                value="all"
                className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
              >
                全部技能
                <span className="text-[10px] text-[var(--skill-muted-foreground)]">{skills.length}</span>
              </TabsTrigger>
              <TabsTrigger
                value="mine"
                className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
              >
                我的技能
                <span className="text-[10px] text-[var(--skill-muted-foreground)]">{userSkills.length}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-8 rounded-full border border-[var(--skill-accent)] bg-transparent px-3 text-[11px] text-[var(--skill-accent)] shadow-none hover:border-[var(--skill-accent)] hover:bg-[var(--skill-accent-soft)] hover:text-[var(--skill-accent)]"
              onClick={() => void refresh()}
              disabled={status === "loading"}
            >
              <RefreshCw className={`size-3.5 ${status === "loading" ? "animate-spin" : ""}`} />
              刷新
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-8 rounded-full border border-[var(--skill-accent)] bg-transparent px-3 text-[11px] text-[var(--skill-accent)] shadow-none hover:border-[var(--skill-accent)] hover:bg-[var(--skill-accent-soft)] hover:text-[var(--skill-accent)]"
              onClick={startCreate}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              创建技能
            </Button>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-2 py-1.5 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <Tabs
              value={group}
              className="w-max gap-0"
              onValueChange={(value) => {
                if (typeof value === "string") {
                  setGroup(value)
                }
              }}
            >
              <TabsList
                className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5"
                aria-label="按技能分组筛选"
              >
                <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
                <TabsTrigger
                  value="all"
                  className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
                >
                  全部
                </TabsTrigger>
                {groupOptions.map((option) => (
                  <TabsTrigger
                    key={option}
                    value={option}
                    className="z-10 h-7 max-w-48 flex-none truncate rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
                  >
                    {option}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>

          <div className="min-w-0 self-end overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:ml-auto">
            <Tabs
              value={contextType}
              className="w-max gap-0"
              onValueChange={(value) => {
                if (value === "all" || value === "none" || value === "file" || value === "folder") {
                  setContextType(value)
                }
              }}
            >
              <TabsList
                className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5"
                aria-label="按上下文类型筛选"
              >
                <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
                <TabsTrigger value="all" className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none">
                  全部
                </TabsTrigger>
                <TabsTrigger value="none" className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none">
                  通用
                </TabsTrigger>
                <TabsTrigger value="file" className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none">
                  单文件
                </TabsTrigger>
                <TabsTrigger value="folder" className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none">
                  文件夹
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </div>

        {errors.length > 0 ? (
          <div className="mb-5 flex gap-3 rounded-[20px] border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="font-medium">部分技能未能加载</p>
              {errors.slice(0, 3).map((error, index) => (
                <p key={`${error.skillPath}-${index}`} className="break-words text-amber-900/80">
                  {error.message}
                </p>
              ))}
              {errors.length > 3 ? <p>另有 {errors.length - 3} 个加载错误。</p> : null}
            </div>
          </div>
        ) : null}

        {status === "loading" && scopedSkills.length === 0 ? (
          <div className="flex min-h-64 items-center justify-center gap-2 text-xs text-[var(--skill-muted-foreground)]">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            正在加载技能...
          </div>
        ) : visibleSkills.length > 0 ? (
          <div className="grid min-w-0 grid-cols-1 items-stretch gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {visibleSkills.map((skill) => (
              <SkillCard
                key={`${skill.source}-${skill.id}`}
                skill={skill}
                onUse={handleUse}
                onEdit={startEdit}
              />
            ))}
          </div>
        ) : (
          <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-[22px] border border-dashed border-[var(--skill-border)] bg-[var(--skill-card)] p-8 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)]">
              <Sparkles className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-medium">
                {scope === "mine" && userSkills.length === 0 ? "还没有我的技能" : "没有匹配的技能"}
              </h3>
              <p className="text-xs text-[var(--skill-muted-foreground)]">
                {scope === "mine" && userSkills.length === 0
                  ? "创建一个全局技能后，它会出现在所有案件中。"
                  : "尝试调整分组或上下文筛选条件。"}
              </p>
            </div>
            {scope === "mine" && userSkills.length === 0 ? (
              <Button
                type="button"
                variant="outline"
                className="rounded-full border-[var(--skill-accent)] text-xs text-[var(--skill-accent)] hover:bg-[var(--skill-accent-soft)]"
                onClick={startCreate}
              >
                <Plus className="size-4" aria-hidden="true" />
                创建技能
              </Button>
            ) : null}
          </div>
        )}
      </div>

      <SkillMaterialDialog
        skill={materialSkill}
        open={materialSkill !== null}
        onOpenChange={(next) => {
          if (!next) {
            setMaterialSkill(null)
          }
        }}
      />
    </ScrollArea>
  )
}
