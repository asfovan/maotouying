import { ScrollArea } from "@/components/ui/scroll-area"
import { SkillCard } from "@/components/skills/skill-card"
import { getSkillGroups } from "@/lib/skills-registry"
import { useRunSkill } from "@/hooks/use-run-skill"
import { useAppStore } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node
    }

    if (node.children?.length) {
      const nested = findNodeByPath(node.children, targetPath)
      if (nested) {
        return nested
      }
    }
  }

  return null
}

export function SkillsPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const selectedFile = useAppStore((state) => state.selectedFile)
  const fileTree = useAppStore((state) => state.fileTree)
  const { runSkill } = useRunSkill()

  const selectedNode = selectedFile ? findNodeByPath(fileTree, selectedFile) : null
  const selectedKind = selectedNode ? (selectedNode.is_dir ? "directory" : "file") : undefined

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-8">
        <div className="space-y-2">
          <h2 className="text-3xl font-semibold tracking-tight">技能中心</h2>
          <p className="text-sm text-muted-foreground">
            从已选文件或文件夹启动律师技能，直接生成可复核的结构化结果。
          </p>
        </div>

        {getSkillGroups().map((group) => (
          <section key={group.label} className="space-y-4">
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
                  currentCase={Boolean(currentCase)}
                  selectedPath={selectedFile}
                  selectedKind={selectedKind}
                  onRun={(skillId) => {
                    void runSkill(skillId)
                  }}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </ScrollArea>
  )
}
