import { useEffect, useState } from "react"
import { ArrowLeft, Loader2, Save } from "lucide-react"
import { readFile } from "@/commands/fs"
import { getUserHome } from "@/commands/system"
import { LazyMilkdownEditor } from "@/components/editor/lazy-milkdown-editor"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { joinPath } from "@/lib/path-utils"
import { parseSkill, type ParsedSkill } from "@/lib/skill-parser"
import type { SkillContextType } from "@/lib/skills-registry"
import { saveUserSkill } from "@/lib/user-skill-writer"
import { showErrorToast, showToast } from "@/stores/toast-store"

interface SkillEditorPanelProps {
  mode: "create" | "edit"
  initialSkill?: ParsedSkill
  onCancel: () => void
  onSaved: () => void
}

interface SkillFormState {
  name: string
  description: string
  contextType: SkillContextType
  userPrompt: string
}

const EMPTY_FORM: SkillFormState = {
  name: "",
  description: "",
  contextType: "none",
  userPrompt: "",
}

function toFormState(skill: ParsedSkill): SkillFormState {
  return {
    name: skill.name,
    description: skill.description,
    contextType: skill.contextType,
    userPrompt: skill.userPromptTemplate,
  }
}

async function loadUserSkillFromDisk(skillId: string): Promise<ParsedSkill> {
  const userHome = await getUserHome()
  const skillPath = joinPath(userHome, ".zhenguo", "skills", skillId, "SKILL.md")
  const raw = await readFile(skillPath)

  return parseSkill(raw, {
    source: "user",
    filePath: skillPath,
  })
}

export function SkillEditorPanel({
  mode,
  initialSkill,
  onCancel,
  onSaved,
}: SkillEditorPanelProps) {
  const [form, setForm] = useState<SkillFormState>(EMPTY_FORM)
  const [loading, setLoading] = useState(mode === "edit")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function hydrate() {
      if (mode !== "edit" || !initialSkill) {
        setLoading(false)
        setForm(EMPTY_FORM)
        return
      }

      setLoading(true)

      try {
        const diskSkill = await loadUserSkillFromDisk(initialSkill.id)
        if (!cancelled) {
          setForm(toFormState(diskSkill))
        }
      } catch (error) {
        if (!cancelled) {
          setForm(toFormState(initialSkill))
          showToast(
            `读取技能失败，已回退为当前缓存内容：${error instanceof Error ? error.message : String(error)}`,
            "error",
          )
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void hydrate()

    return () => {
      cancelled = true
    }
  }, [initialSkill, mode])

  async function handleSave() {
    if (mode === "edit" && !initialSkill) {
      return
    }

    const name = form.name.trim()
    const description = form.description.trim()
    const userPrompt = form.userPrompt.trim()

    if (!name || !description || !userPrompt) {
      return
    }

    setSaving(true)

    try {
      const userHome = await getUserHome()
      await saveUserSkill({
        id: initialSkill?.id ?? `user-${Date.now().toString(36)}`,
        name,
        description,
        contextType: form.contextType,
        userPrompt,
        userHome,
      })
      showToast(mode === "edit" ? "技能已更新" : "技能已创建", "success")
      onSaved()
    } catch (error) {
      showErrorToast(error, { operation: "保存技能" })
    } finally {
      setSaving(false)
    }
  }

  const editorKey = `skill-editor-${mode}-${initialSkill?.id ?? "new"}`
  const saveDisabled =
    loading ||
    saving ||
    (mode === "edit" && !initialSkill) ||
    !form.name.trim() ||
    !form.description.trim() ||
    !form.userPrompt.trim()

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-start justify-between gap-4 border-b px-8 py-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="icon-sm" onClick={onCancel} tooltip="返回技能列表">
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <h2 className="text-3xl font-semibold tracking-tight">
              {mode === "edit" ? "编辑自定义技能" : "创建自定义技能"}
            </h2>
          </div>
          <p className="pl-9 text-sm text-muted-foreground">
            技能会保存到用户目录 `~/.zhenguo/skills/`，并自动创建空的 `scripts/` 文件夹。
          </p>
        </div>

        <div className="flex items-center gap-2">
          {loading ? (
            <div className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在读取
            </div>
          ) : null}
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saveDisabled}>
            <Save className="mr-2 h-4 w-4" />
            {saving ? "保存中..." : "保存"}
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="skill-name">技能名称</Label>
              <Input
                id="skill-name"
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                placeholder="例如：生成庭审提纲"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="skill-context-type">所需上下文</Label>
              <Select
                value={form.contextType}
                onValueChange={(value) => {
                  if (value) {
                    setForm((current) => ({
                      ...current,
                      contextType: value as SkillContextType,
                    }))
                  }
                }}
              >
                <SelectTrigger id="skill-context-type" className="w-full bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">通用（无需选择文件）</SelectItem>
                  <SelectItem value="file">需要选择文件</SelectItem>
                  <SelectItem value="folder">需要选择文件夹</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="skill-description">技能描述</Label>
            <Input
              id="skill-description"
              value={form.description}
              onChange={(event) =>
                setForm((current) => ({ ...current, description: event.target.value }))
              }
              placeholder="说明该技能适合处理什么问题"
            />
          </div>

          <div className="space-y-2">
            <Label>工作流程</Label>
            <div className="min-h-[420px] rounded-2xl border bg-card p-4 shadow-sm">
              <LazyMilkdownEditor
                editorKey={editorKey}
                initialValue={form.userPrompt}
                disabled={loading}
                onChange={(next) => setForm((current) => ({ ...current, userPrompt: next }))}
                onError={(message) => showToast(message, "error")}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
