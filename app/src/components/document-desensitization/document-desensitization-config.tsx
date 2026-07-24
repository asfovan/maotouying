import { useState } from "react"
import { Check, FileText, LockKeyhole, Pencil, Plus, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  DESENSITIZATION_FIELD_DEFINITIONS,
  getActiveCustomDesensitizationFields,
  getEditableDesensitizationField,
  type CustomDesensitizationField,
  type DesensitizationFieldId,
  type DocumentDesensitizationConfig,
} from "@/lib/document-desensitization-prompts"
import { cn } from "@/lib/utils"

interface DocumentDesensitizationConfigProps {
  value: DocumentDesensitizationConfig
  onChange: (nextValue: DocumentDesensitizationConfig) => void
  sourceFileLabel?: string | null
  saveStatus?: "idle" | "loading" | "saving" | "saved" | "error"
  disabled?: boolean
}

interface PresetFieldCardProps {
  fieldId: DesensitizationFieldId
  config: DocumentDesensitizationConfig
  disabled: boolean
  onToggle: (fieldId: DesensitizationFieldId) => void
  onUpdate: (
    fieldId: DesensitizationFieldId,
    patch: Partial<Pick<CustomDesensitizationField, "title" | "description">>,
  ) => void
}

interface CustomFieldCardProps {
  field: CustomDesensitizationField
  index: number
  disabled: boolean
  onUpdate: (
    fieldId: string,
    patch: Partial<Pick<CustomDesensitizationField, "title" | "description">>,
  ) => void
  onToggle: (fieldId: string) => void
  onRemove: (fieldId: string) => void
}

function createCustomField(): CustomDesensitizationField {
  return {
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title: "",
    description: "",
    enabled: true,
  }
}

interface FieldEditorSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  fieldKey: string
  title: string
  description: string
  disabled: boolean
  titleEditable?: boolean
  onUpdate: (patch: Partial<Pick<CustomDesensitizationField, "title" | "description">>) => void
}

function FieldEditorSheet({
  open,
  onOpenChange,
  fieldKey,
  title,
  description,
  disabled,
  titleEditable = true,
  onUpdate,
}: FieldEditorSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="skills-reference-surface max-h-[min(78dvh,680px)] gap-0 rounded-t-[24px] border-[var(--skill-border)] bg-[var(--skill-canvas)] text-[var(--skill-foreground)] shadow-[0_-12px_40px_rgb(31_38_33_/_12%)]"
      >
        <SheetHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-14">
          <SheetTitle className="text-sm font-semibold">编辑字段</SheetTitle>
          <SheetDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
            {titleEditable
              ? "调整字段名称以及识别、替换规则；修改会自动保存到当前配置。"
              : "系统字段名称固定；可调整识别与替换规则，修改会自动保存到当前配置。"}
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 overflow-y-auto">
          <div className="mx-auto grid w-full max-w-[760px] gap-4 px-5 py-5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor={`${fieldKey}-sheet-title`} className="text-xs">字段名称</Label>
                {!titleEditable ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--skill-muted-foreground)]">
                    <LockKeyhole className="size-3" aria-hidden="true" />
                    系统字段
                  </span>
                ) : null}
              </div>
              <Input
                id={`${fieldKey}-sheet-title`}
                value={title}
                onChange={(event) => onUpdate({ title: event.target.value })}
                placeholder="输入字段名称"
                disabled={disabled || !titleEditable}
                aria-describedby={!titleEditable ? `${fieldKey}-sheet-title-hint` : undefined}
                className={cn(
                  "h-9 rounded-xl border-[var(--skill-border)] bg-[var(--skill-card)] text-sm shadow-none",
                  !titleEditable && "bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)] opacity-100",
                )}
              />
              {!titleEditable ? (
                <p
                  id={`${fieldKey}-sheet-title-hint`}
                  className="text-[11px] leading-5 text-[var(--skill-muted-foreground)]"
                >
                  系统字段名称用于稳定识别字段身份和统计结果，不支持修改。
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${fieldKey}-sheet-description`} className="text-xs">识别与替换规则</Label>
              <Textarea
                id={`${fieldKey}-sheet-description`}
                value={description}
                onChange={(event) => onUpdate({ description: event.target.value })}
                placeholder={"说明触发特征、识别范围和替换方式。\n示例：识别开户行及账号，保留银行名称，账号统一替换为 xxxxxxxx。"}
                disabled={disabled}
                className="min-h-36 resize-y rounded-xl border-[var(--skill-border)] bg-[var(--skill-card)] text-sm leading-6 shadow-none"
              />
            </div>
          </div>
        </div>

        <SheetFooter className="border-t border-[var(--skill-border)] bg-[var(--skill-card)] px-5 py-3">
          <div className="mx-auto flex w-full max-w-[760px] justify-center">
            <SheetClose render={<Button type="button" variant="outline" size="sm" className="rounded-full px-4" />}>
              完成
            </SheetClose>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function FieldSelectionIndicator({ selected, fallback }: { selected: boolean; fallback?: number }) {
  return (
    <span
      className={cn(
        "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border text-[8px] font-semibold transition-colors",
        selected
          ? "border-[var(--skill-accent)] bg-[var(--skill-accent)] text-[var(--skill-accent-foreground)]"
          : "border-[var(--skill-border-strong)] text-[var(--skill-muted-foreground)]",
      )}
      aria-hidden="true"
    >
      {selected ? <Check className="size-2.5" /> : fallback}
    </span>
  )
}

function PresetFieldCard({
  fieldId,
  config,
  disabled,
  onToggle,
  onUpdate,
}: PresetFieldCardProps) {
  const [editorOpen, setEditorOpen] = useState(false)
  const field = getEditableDesensitizationField(fieldId, config)
  const checked = config.selectedFieldIds.includes(fieldId)

  return (
    <>
      <div
        className={cn(
          "group grid h-[76px] grid-cols-[minmax(0,1fr)_2.5rem] items-stretch overflow-hidden rounded-[16px] border border-dashed transition-colors hover:bg-[#EBEAE4] dark:hover:bg-[var(--skill-muted)]",
          checked ? "border-[var(--skill-accent)]/55 bg-[var(--skill-accent-soft)]" : "border-[var(--skill-border-strong)] bg-transparent",
          disabled && "opacity-60",
        )}
      >
        <Button
          unstyled
          type="button"
          aria-pressed={checked}
          disabled={disabled}
          onClick={() => onToggle(fieldId)}
          className="flex h-full min-w-0 items-start gap-2.5 rounded-l-[inherit] px-3 py-2.5 text-left"
        >
          <FieldSelectionIndicator selected={checked} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold leading-4">{field.title}</span>
            <span className="mt-1 block h-8 line-clamp-2 text-[11px] leading-4 text-[var(--skill-muted-foreground)]">
              {field.description}
            </span>
          </span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => setEditorOpen(true)}
          disabled={disabled}
          className="self-center justify-self-center rounded-full text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-card)] hover:text-[var(--skill-foreground)]"
          tooltip={`编辑${field.title}`}
          tooltipSide="bottom"
        >
          <Pencil className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      <FieldEditorSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        fieldKey={fieldId}
        title={field.title}
        description={field.description}
        disabled={disabled}
        titleEditable={false}
        onUpdate={(patch) => onUpdate(fieldId, patch)}
      />
    </>
  )
}

function CustomFieldCard({
  field,
  index,
  disabled,
  onUpdate,
  onToggle,
  onRemove,
}: CustomFieldCardProps) {
  const [editorOpen, setEditorOpen] = useState(false)
  const title = field.title.trim() || `自定义字段 ${index + 1}`
  const complete = Boolean(field.title.trim() && field.description.trim())
  const selected = field.enabled !== false
  const status = !complete ? "待完善" : selected ? "已启用" : "未启用"

  return (
    <>
      <div
        className={cn(
          "group grid h-[76px] grid-cols-[minmax(0,1fr)_2.5rem_2.5rem] items-stretch overflow-hidden rounded-[16px] border border-dashed transition-colors hover:bg-[#EBEAE4] dark:hover:bg-[var(--skill-muted)]",
          selected ? "border-[var(--skill-accent)]/55 bg-[var(--skill-accent-soft)]" : "border-[var(--skill-border-strong)] bg-transparent",
          disabled && "opacity-60",
        )}
      >
        <Button
          unstyled
          type="button"
          aria-pressed={selected}
          onClick={() => onToggle(field.id)}
          disabled={disabled}
          className="flex h-full min-w-0 items-start gap-2.5 rounded-l-[inherit] px-3 py-2.5 text-left"
        >
          <FieldSelectionIndicator selected={selected} fallback={index + 1} />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5 leading-4">
              <span className="min-w-0 truncate text-xs font-semibold">{title}</span>
              <Badge
                variant={!complete ? "warning" : selected ? "success" : "muted"}
                size="xs"
                className="shrink-0"
              >
                {status}
              </Badge>
            </span>
            <span className="mt-1 block h-8 line-clamp-2 text-[11px] leading-4 text-[var(--skill-muted-foreground)]">
              {field.description || "填写名称和规则后，字段会参与后续脱敏。"}
            </span>
          </span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => setEditorOpen(true)}
          disabled={disabled}
          className="self-center justify-self-center rounded-full text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-card)] hover:text-[var(--skill-foreground)]"
          tooltip={`编辑${title}`}
          tooltipSide="bottom"
        >
          <Pencil className="size-3.5" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => onRemove(field.id)}
          disabled={disabled}
          className="self-center justify-self-center rounded-full text-[var(--skill-muted-foreground)] hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300"
          tooltip={`删除${title}`}
          tooltipSide="bottom"
          aria-label={`删除${title}`}
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      <FieldEditorSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        fieldKey={field.id}
        title={field.title}
        description={field.description}
        disabled={disabled}
        onUpdate={(patch) => onUpdate(field.id, patch)}
      />
    </>
  )
}

export function DocumentDesensitizationConfigView({
  value,
  onChange,
  sourceFileLabel = null,
  saveStatus = "idle",
  disabled = false,
}: DocumentDesensitizationConfigProps) {
  const activeCustomFields = getActiveCustomDesensitizationFields(value)
  const incompleteCustomFieldCount = value.customFields.length - activeCustomFields.length

  function toggleField(fieldId: DesensitizationFieldId) {
    const nextFieldIds = value.selectedFieldIds.includes(fieldId)
      ? value.selectedFieldIds.filter((item) => item !== fieldId)
      : [...value.selectedFieldIds, fieldId]

    onChange({
      ...value,
      selectedFieldIds: nextFieldIds,
    })
  }

  function updatePresetField(
    fieldId: DesensitizationFieldId,
    patch: Partial<Pick<CustomDesensitizationField, "title" | "description">>,
  ) {
    const current = getEditableDesensitizationField(fieldId, value)
    onChange({
      ...value,
      fieldOverrides: {
        ...(value.fieldOverrides ?? {}),
        [fieldId]: {
          title: patch.title ?? current.title,
          description: patch.description ?? current.description,
        },
      },
    })
  }

  function updateCustomField(
    fieldId: string,
    patch: Partial<Pick<CustomDesensitizationField, "title" | "description">>,
  ) {
    onChange({
      ...value,
      customFields: value.customFields.map((field) => (
        field.id === fieldId ? { ...field, ...patch } : field
      )),
    })
  }

  function toggleCustomField(fieldId: string) {
    onChange({
      ...value,
      customFields: value.customFields.map((field) => (
        field.id === fieldId
          ? { ...field, enabled: field.enabled === false }
          : field
      )),
    })
  }

  function removeCustomField(fieldId: string) {
    onChange({
      ...value,
      customFields: value.customFields.filter((field) => field.id !== fieldId),
    })
  }

  function addCustomField() {
    onChange({
      ...value,
      customFields: [...value.customFields, createCustomField()],
    })
  }

  function selectAllPresetFields() {
    onChange({
      ...value,
      selectedFieldIds: DESENSITIZATION_FIELD_DEFINITIONS.map((field) => field.id),
    })
  }

  function clearPresetFields() {
    onChange({
      ...value,
      selectedFieldIds: [],
    })
  }

  return (
    <div className="skills-reference-surface h-full min-h-0 overflow-y-auto bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
      <div className="mx-auto w-full max-w-[1180px] px-4 py-4 sm:px-6 lg:px-8">
          <div className="mb-4 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[14px] border border-[var(--skill-border)] bg-[var(--skill-card)] px-3 py-2 text-[11px] text-[var(--skill-muted-foreground)]">
            <span className="shrink-0 font-medium text-[var(--skill-foreground)]">
              本账号全局配置 · {saveStatus === "error" ? "自动保存失败" : saveStatus === "loading" ? "正在加载" : saveStatus === "saving" ? "正在自动保存" : "自动保存"}
            </span>
            <span className="hidden text-[var(--skill-border-strong)] sm:inline" aria-hidden="true">|</span>
            <span className="flex min-w-0 items-center gap-1.5">
              <FileText className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="shrink-0">当前待处理源文件：</span>
              <span className="truncate text-[var(--skill-foreground)]">
                {sourceFileLabel ?? "未选择文件"}
              </span>
            </span>
          </div>
          <section className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <SectionHeading
                step="STEP 1"
                title="选择常用字段"
                description="勾选需要处理的敏感信息；展开字段可微调识别与替换规则。"
              />
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="rounded-full px-2 text-[11px]"
                  onClick={selectAllPresetFields}
                  disabled={disabled || value.selectedFieldIds.length === DESENSITIZATION_FIELD_DEFINITIONS.length}
                >
                  全选
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="rounded-full px-2 text-[11px]"
                  onClick={clearPresetFields}
                  disabled={disabled || value.selectedFieldIds.length === 0}
                >
                  清空
                </Button>
                <Badge variant="muted" size="sm" className="ml-1">
                  {value.selectedFieldIds.length}/{DESENSITIZATION_FIELD_DEFINITIONS.length}
                </Badge>
              </div>
            </div>

            <div className="mt-4 grid items-start gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {DESENSITIZATION_FIELD_DEFINITIONS.map((field) => (
                <PresetFieldCard
                  key={field.id}
                  fieldId={field.id}
                  config={value}
                  disabled={disabled}
                  onToggle={toggleField}
                  onUpdate={updatePresetField}
                />
              ))}
            </div>

            <div className="my-5 border-t border-[var(--skill-border)]" />

            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <SectionHeading
                step="STEP 2"
                title="补充自定义字段"
                description="适合项目名称、账号、内部编号等案件特有信息；名称与规则填写完整后自动启用。"
              />
              <Badge variant={incompleteCustomFieldCount > 0 ? "warning" : "muted"} size="sm" className="shrink-0">
                {activeCustomFields.length} 个已启用
              </Badge>
            </div>

            {value.customFields.length > 0 ? (
              <div className="mt-4 grid items-start gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {value.customFields.map((field, index) => (
                  <CustomFieldCard
                    key={field.id}
                    field={field}
                    index={index}
                    disabled={disabled}
                    onUpdate={updateCustomField}
                    onToggle={toggleCustomField}
                    onRemove={removeCustomField}
                  />
                ))}
              </div>
            ) : (
              <div className="mt-4 flex min-h-24 flex-col items-center justify-center rounded-[18px] border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-card)] px-5 py-5 text-center">
                <p className="text-xs font-medium">暂无自定义字段</p>
                <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
                  常用字段已覆盖多数文书场景，需要时再补充案件专属规则。
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs shadow-none"
                  onClick={addCustomField}
                  disabled={disabled}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  新增字段
                </Button>
              </div>
            )}
          </section>
      </div>
    </div>
  )
}

function SectionHeading({
  step,
  title,
  description,
}: {
  step: string
  title: string
  description: string
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">{step}</span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">{description}</p>
    </div>
  )
}
