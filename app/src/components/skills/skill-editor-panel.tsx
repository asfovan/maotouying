import { useEffect, useId, useRef, useState } from "react"
import {
  ArrowLeft,
  ChevronDown,
  CircleHelp,
  Loader2,
  Maximize2,
  Minimize2,
  Save,
  Settings2,
  TriangleAlert,
} from "lucide-react"
import { getUserHome } from "@/commands/system"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { LazyMilkdownEditor } from "@/components/editor/lazy-milkdown-editor"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { SKILL_ICON_MAP } from "@/lib/skill-icons"
import { SKILL_GROUP_ORDER, type SkillContextType } from "@/lib/skill-types"
import { saveUserSkill } from "@/lib/user-skill-writer"
import {
  isSkillEditorDirty,
  useSkillCatalogStore,
} from "@/stores/skill-catalog-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

type SkillHelpTopic = "context" | "conversation-title" | "system-addon"

const CONTEXT_TYPE_LABELS: Record<SkillContextType, string> = {
  none: "通用（无需材料）",
  file: "单个文件",
  folder: "文件夹",
}

const SKILL_ICON_LABELS: Record<string, string> = {
  Calendar: "日历",
  FileSearch: "文件检索",
  FileText: "文档",
  FolderSearch: "文件夹检索",
  ListChecks: "任务清单",
  Scale: "法律天平",
  Sparkles: "智能助手",
}

const SKILL_ICON_OPTIONS = Object.entries(SKILL_ICON_MAP).map(([value, Icon]) => ({
  value,
  label: SKILL_ICON_LABELS[value] ?? value,
  Icon,
}))

interface SkillHelpButtonProps {
  label: string
  onClick: () => void
}

function SkillHelpButton({ label, onClick }: SkillHelpButtonProps) {
  return (
    <Button
      type="button"
      unstyled
      className="flex size-6 shrink-0 items-center justify-center rounded-full text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35"
      aria-label={label}
      onClick={onClick}
    >
      <CircleHelp className="size-3.5" aria-hidden="true" />
    </Button>
  )
}

export function SkillEditorPanel() {
  const fieldIdPrefix = useId()
  const editorSession = useSkillCatalogStore((state) => state.editorSession)
  const updateDraft = useSkillCatalogStore((state) => state.updateDraft)
  const closeEditor = useSkillCatalogStore((state) => state.closeEditor)
  const refresh = useSkillCatalogStore((state) => state.refresh)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [helpTopic, setHelpTopic] = useState<SkillHelpTopic | null>(null)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [workflowExpanded, setWorkflowExpanded] = useState(false)
  const [saving, setSaving] = useState(false)
  const contentAreaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!workflowExpanded) {
      return
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setWorkflowExpanded(false)
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [workflowExpanded])

  if (!editorSession) {
    return null
  }

  const { draft, mode } = editorSession
  const availableGroups = SKILL_GROUP_ORDER.includes(draft.group as (typeof SKILL_GROUP_ORDER)[number])
    ? SKILL_GROUP_ORDER
    : [...SKILL_GROUP_ORDER, draft.group]
  const SelectedSkillIcon = SKILL_ICON_MAP[draft.icon] ?? SKILL_ICON_MAP.Sparkles
  const selectedSkillIconLabel = SKILL_ICON_LABELS[draft.icon] ?? "智能助手"

  function requestCancel() {
    if (isSkillEditorDirty(useSkillCatalogStore.getState().editorSession)) {
      setDiscardOpen(true)
      return
    }
    closeEditor()
  }

  function toggleWorkflowExpanded() {
    if (!workflowExpanded) {
      contentAreaRef.current?.scrollTo({ top: 0, left: 0 })
    }
    setWorkflowExpanded((current) => !current)
  }

  async function handleSave() {
    const normalizedDraft = {
      ...draft,
      name: draft.name.trim(),
      description: draft.description.trim(),
      group: draft.group.trim(),
      conversationTitle: draft.conversationTitle.trim(),
      userPromptTemplate: draft.userPromptTemplate.trim(),
      systemAddon: draft.systemAddon.trim(),
    }
    if (
      !normalizedDraft.name
      || !normalizedDraft.description
      || !normalizedDraft.group
      || !normalizedDraft.conversationTitle
      || !normalizedDraft.userPromptTemplate
      || !normalizedDraft.systemAddon
    ) {
      return
    }

    setSaving(true)
    try {
      const userHome = await getUserHome()
      await saveUserSkill({ draft: normalizedDraft, userHome })
      await refresh()
      closeEditor()
      showToast(mode === "edit" ? "技能已更新" : "技能已创建", "success")
    } catch (error) {
      showErrorToast(error, { operation: "保存技能" })
    } finally {
      setSaving(false)
    }
  }

  const saveDisabled =
    saving
    || !draft.name.trim()
    || !draft.description.trim()
    || !draft.group.trim()
    || !draft.conversationTitle.trim()
    || !draft.userPromptTemplate.trim()
    || !draft.systemAddon.trim()

  return (
    <div className="skills-reference-surface flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
      <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--skill-border)] px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            type="button"
            unstyled
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)] transition-colors hover:bg-[var(--skill-muted-hover)] hover:text-[var(--skill-foreground)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35"
            aria-label="返回技能列表"
            onClick={requestCancel}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Button>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold tracking-tight">
              {mode === "edit" ? "编辑我的技能" : "创建技能"}
            </h2>
            <p className="mt-0.5 truncate text-[11px] text-[var(--skill-muted-foreground)]">
              {mode === "edit" ? "调整技能信息、工作流程与运行约束" : "配置一个可在所有案件中复用的个人技能"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full border-transparent bg-transparent px-4 text-xs text-[var(--skill-muted-foreground)] shadow-none hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]"
            onClick={requestCancel}
            disabled={saving}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            className="rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
            onClick={() => void handleSave()}
            disabled={saveDisabled}
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {saving ? "保存中..." : "保存"}
          </Button>
        </div>
      </div>

      <ScrollArea
        fadeEdges={!workflowExpanded}
        hideScrollbar={workflowExpanded}
        viewportRef={contentAreaRef}
        className="min-h-0 min-w-0 flex-1 [--scroll-fade-color:var(--skill-canvas)]"
        viewportClassName={`relative ${workflowExpanded ? "!overflow-hidden" : "px-4 py-5 sm:px-6 lg:px-8"}`}
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-8">
          <section className="grid min-w-0 gap-4 rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] min-[600px]:grid-cols-2">
            <div className="min-w-0 border-b border-[var(--skill-border)] pb-3 min-[600px]:col-span-2">
              <h3 className="text-sm font-semibold">基础信息</h3>
              <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">用于技能中心展示，并决定运行前需要选择哪类案件材料。</p>
            </div>
            <div className="grid min-w-0 grid-cols-[72px_minmax(0,1fr)] items-center gap-3">
              <span className="whitespace-nowrap text-xs leading-none font-medium select-none">技能名称</span>
              <Input
                id={`${fieldIdPrefix}-skill-name`}
                aria-label="技能名称"
                value={draft.name}
                onChange={(event) => updateDraft({ name: event.target.value })}
                placeholder="例如：生成庭审提纲"
                className="bg-[var(--skill-card)]"
              />
            </div>

            <div className="grid min-w-0 grid-cols-[100px_minmax(0,1fr)] items-center gap-3">
              <div className="flex items-center gap-1">
                <span className="whitespace-nowrap text-xs leading-none font-medium select-none">上下文类型</span>
                <SkillHelpButton
                  label="查看上下文类型说明"
                  onClick={() => setHelpTopic("context")}
                />
              </div>
              <Select
                value={draft.contextType}
                onValueChange={(value) => {
                  if (value) {
                    updateDraft({ contextType: value as SkillContextType })
                  }
                }}
              >
                <SelectTrigger id={`${fieldIdPrefix}-skill-context-type`} aria-label="上下文类型" className="w-full bg-[var(--skill-card)]">
                  <SelectValue>{() => CONTEXT_TYPE_LABELS[draft.contextType]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">通用（无需材料）</SelectItem>
                  <SelectItem value="file">单个文件</SelectItem>
                  <SelectItem value="folder">文件夹</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid min-w-0 grid-cols-[72px_minmax(0,1fr)] items-center gap-3 min-[600px]:col-span-2">
              <span className="whitespace-nowrap text-xs leading-none font-medium select-none">技能说明</span>
              <Input
                id={`${fieldIdPrefix}-skill-description`}
                aria-label="技能说明"
                value={draft.description}
                onChange={(event) => updateDraft({ description: event.target.value })}
                placeholder="说明该技能适合处理什么问题"
                className="bg-[var(--skill-card)]"
              />
            </div>
          </section>

          <section
            className={workflowExpanded
              ? "absolute inset-0 z-30 flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden bg-[var(--skill-canvas)] p-4 sm:p-6"
              : "min-w-0 space-y-2"}
          >
            <div className="flex shrink-0 items-end justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">工作流程</h3>
                <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">描述技能应执行的步骤、分析方式和输出格式。</p>
              </div>
              <Button
                type="button"
                unstyled
                className="flex size-6 items-center justify-center rounded-full bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)] transition-colors hover:bg-[var(--skill-muted-hover)] hover:text-[var(--skill-foreground)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35"
                aria-label={workflowExpanded ? "退出工作流程全屏" : "全屏编辑工作流程"}
                aria-pressed={workflowExpanded}
                tooltip={workflowExpanded ? "退出全屏" : "全屏编辑"}
                tooltipSide="left"
                onClick={toggleWorkflowExpanded}
              >
                {workflowExpanded
                  ? <Minimize2 className="size-3.5" aria-hidden="true" />
                  : <Maximize2 className="size-3.5" aria-hidden="true" />}
              </Button>
            </div>
            <LazyMilkdownEditor
              editorKey={`${fieldIdPrefix}-skill-editor-${mode}-${draft.id}`}
              initialValue={draft.userPromptTemplate}
              disabled={saving}
              fillAvailableSpace={workflowExpanded}
              onChange={(next) => updateDraft({ userPromptTemplate: next })}
              onError={(message) => showToast(message, "error")}
            />
          </section>

          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <CollapsibleTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto min-h-12 w-full justify-between rounded-[18px] border border-[var(--skill-border)] bg-[var(--skill-card)] px-5 py-2.5 text-[var(--skill-foreground)] shadow-none hover:border-[var(--skill-border)] hover:bg-[var(--skill-muted)]"
                />
              }
            >
              <span className="inline-flex items-center gap-3 text-left">
                <Settings2 className="size-4" aria-hidden="true" />
                <span>
                  <span className="block text-sm font-semibold">高级设置</span>
                  <span className="mt-0.5 block text-[11px] font-normal text-[var(--skill-muted-foreground)]">分组、图标、会话标题与系统级约束</span>
                </span>
              </span>
              <ChevronDown
                className={`size-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-3">
              <section className="grid min-w-0 gap-5 rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={`${fieldIdPrefix}-skill-group`} className="text-xs">分组</Label>
                  <Select value={draft.group} onValueChange={(value) => value && updateDraft({ group: value })}>
                    <SelectTrigger id={`${fieldIdPrefix}-skill-group`} className="w-full bg-[var(--skill-card)]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {availableGroups.map((group) => (
                        <SelectItem key={group} value={group}>{group}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`${fieldIdPrefix}-skill-icon`} className="text-xs">技能图标</Label>
                  <Select value={draft.icon} onValueChange={(value) => value && updateDraft({ icon: value })}>
                    <SelectTrigger id={`${fieldIdPrefix}-skill-icon`} className="w-full bg-[var(--skill-card)]">
                      <SelectValue>
                        {() => (
                          <span className="flex min-w-0 items-center gap-2">
                            <SelectedSkillIcon className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
                            <span className="truncate">{selectedSkillIconLabel}</span>
                          </span>
                        )}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {SKILL_ICON_OPTIONS.map(({ value, label, Icon }) => (
                        <SelectItem key={value} value={value}>
                          <Icon className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
                          <span>{label}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2 md:col-span-2">
                  <div className="flex items-center gap-1">
                    <Label htmlFor={`${fieldIdPrefix}-skill-conversation-title`} className="text-xs">运行后会话标题</Label>
                    <SkillHelpButton
                      label="查看运行后会话标题说明"
                      onClick={() => setHelpTopic("conversation-title")}
                    />
                  </div>
                  <Input
                    id={`${fieldIdPrefix}-skill-conversation-title`}
                    value={draft.conversationTitle}
                    onChange={(event) => updateDraft({ conversationTitle: event.target.value })}
                    placeholder="例如：庭审提纲：{caseName}"
                    className="bg-[var(--skill-card)]"
                  />
                </div>

                <div className="space-y-2 md:col-span-2">
                  <div className="flex items-center gap-1">
                    <Label htmlFor={`${fieldIdPrefix}-skill-system-addon`} className="text-xs">系统约束（高级）</Label>
                    <SkillHelpButton
                      label="查看系统约束说明"
                      onClick={() => setHelpTopic("system-addon")}
                    />
                  </div>
                  <Textarea
                    id={`${fieldIdPrefix}-skill-system-addon`}
                    value={draft.systemAddon}
                    onChange={(event) => updateDraft({ systemAddon: event.target.value })}
                    className="min-h-32 bg-[var(--skill-card)]"
                    placeholder="填写不可被普通工作流程覆盖的硬性约束"
                  />
                </div>
              </section>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </ScrollArea>

      <Dialog
        open={helpTopic !== null}
        onOpenChange={(open) => {
          if (!open) {
            setHelpTopic(null)
          }
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>
              {helpTopic === "context" && "上下文类型说明"}
              {helpTopic === "conversation-title" && "运行后会话标题"}
              {helpTopic === "system-addon" && "系统约束（高级）"}
            </DialogTitle>
            <DialogDescription>
              {helpTopic === "context" && "选择技能运行时需要引用的材料范围。"}
              {helpTopic === "conversation-title" && "设置技能运行后创建的 AI 助手会话名称。"}
              {helpTopic === "system-addon" && "设置必须始终遵守、且不能被普通工作流程覆盖的边界。"}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3 leading-6 text-[var(--skill-foreground)]">
            {helpTopic === "context" ? (
              <div className="space-y-3">
                <p><strong>通用（无需材料）：</strong>无需选择材料，适合通用问答、起草或分析。</p>
                <p><strong>单个文件：</strong>运行前选择一个文件，技能只围绕该文件处理。</p>
                <p><strong>文件夹：</strong>运行前选择一个目录，可综合分析目录中的多个文件。</p>
              </div>
            ) : null}
            {helpTopic === "conversation-title" ? (
              <p>
                该标题会显示在 AI 助手的历史记录中。支持 {"{name}"}、{"{caseName}"}、{"{basename}"} 和 {"{date}"} 等变量，运行时会替换为实际内容。
              </p>
            ) : null}
            {helpTopic === "system-addon" ? (
              <div className="space-y-3">
                <p>该内容会以比“工作流程”更高的 system prompt 优先级发送，因此并非与工作流程完全重复。</p>
                <p>普通步骤、输出结构和写作要求请直接写在工作流程中；这里只保留安全边界、禁止事项或必须始终遵守的规则。</p>
              </div>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>

      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent
          size="sm"
          className="skills-reference-surface gap-0 overflow-hidden rounded-[22px] bg-[var(--skill-canvas)] p-0 text-[var(--skill-foreground)] shadow-[0_24px_70px_rgb(37_38_34/18%)] ring-1 ring-[var(--skill-border)]"
        >
          <AlertDialogHeader className="px-5 py-5">
            <div className="flex items-start gap-3.5">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                <TriangleAlert className="size-4.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <AlertDialogTitle className="text-base leading-6 font-semibold">放弃当前编辑？</AlertDialogTitle>
                <AlertDialogDescription className="mt-1.5 text-xs leading-5 text-[var(--skill-muted-foreground)]">
                  「{draft.name.trim() || "未命名技能"}」中尚未保存的内容会被永久丢弃，且无法恢复。
                </AlertDialogDescription>
              </div>
            </div>
          </AlertDialogHeader>
          <AlertDialogFooter className="mx-0 mb-0 rounded-none border-[var(--skill-border)] bg-[#FAF9F5] px-5 py-3.5 dark:bg-[var(--skill-canvas)]">
            <AlertDialogCancel size="sm" className="rounded-full border-[var(--skill-border)] bg-transparent px-4 shadow-none">继续编辑</AlertDialogCancel>
            <AlertDialogAction
              size="sm"
              className="rounded-full px-4"
              onClick={() => {
                setDiscardOpen(false)
                closeEditor()
              }}
            >
              放弃草稿
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
