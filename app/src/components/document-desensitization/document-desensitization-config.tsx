import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  DESENSITIZATION_FIELD_DEFINITIONS,
  getActiveCustomDesensitizationFields,
  getEditableDesensitizationField,
  getConfiguredFieldTitles,
  type CustomDesensitizationField,
  type DesensitizationFieldId,
  type DocumentDesensitizationConfig,
} from "@/lib/document-desensitization-prompts"

interface DocumentDesensitizationConfigProps {
  value: DocumentDesensitizationConfig
  onChange: (nextValue: DocumentDesensitizationConfig) => void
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
  onRemove: (fieldId: string) => void
}

function createCustomField(): CustomDesensitizationField {
  return {
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title: "",
    description: "",
  }
}

function PresetFieldCard({
  fieldId,
  config,
  disabled,
  onToggle,
  onUpdate,
}: PresetFieldCardProps) {
  const field = getEditableDesensitizationField(fieldId, config)
  const checked = config.selectedFieldIds.includes(fieldId)

  return (
    <Collapsible
      className={`rounded-2xl border bg-card shadow-sm transition-colors ${
        checked ? "border-primary/60" : "border-border"
      } ${disabled ? "opacity-60" : ""}`}
    >
      <div className="flex items-start gap-3 border-b px-4 py-3">
        <Checkbox
          className="mt-1"
          checked={checked}
          disabled={disabled}
          onCheckedChange={() => onToggle(fieldId)}
          aria-label={`启用${field.title}`}
        />
        <CollapsibleTrigger className="group flex min-w-0 flex-1 items-start gap-2 text-left">
          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground group-data-[panel-open]:hidden" />
          <ChevronDown className="mt-0.5 hidden h-4 w-4 shrink-0 text-muted-foreground group-data-[panel-open]:block" />
          <div className="min-w-0 space-y-1">
            <div className="truncate text-sm font-semibold text-foreground">{field.title}</div>
            <div className="line-clamp-2 min-h-10 whitespace-pre-line text-xs leading-5 text-muted-foreground">
              {field.description}
            </div>
          </div>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <div className="space-y-3 p-4">
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-title`}>title 标题</Label>
            <Input
              id={`${fieldId}-title`}
              value={field.title}
              onChange={(event) => onUpdate(fieldId, { title: event.target.value })}
              disabled={disabled}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-description`}>详细说明</Label>
            <Textarea
              id={`${fieldId}-description`}
              value={field.description}
              onChange={(event) => onUpdate(fieldId, { description: event.target.value })}
              disabled={disabled}
              className="min-h-36"
            />
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function CustomFieldCard({
  field,
  index,
  disabled,
  onUpdate,
  onRemove,
}: CustomFieldCardProps) {
  const title = field.title.trim() || `自定义字段 ${index + 1}`

  return (
    <Collapsible defaultOpen className={`rounded-2xl border bg-card shadow-sm ${disabled ? "opacity-60" : ""}`}>
      <div className="flex items-start gap-3 border-b px-4 py-3">
        <CollapsibleTrigger className="group flex min-w-0 flex-1 items-start gap-2 text-left">
          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground group-data-[panel-open]:hidden" />
          <ChevronDown className="mt-0.5 hidden h-4 w-4 shrink-0 text-muted-foreground group-data-[panel-open]:block" />
          <div className="min-w-0 space-y-1">
            <div className="truncate text-sm font-semibold text-foreground">{title}</div>
            <div className="line-clamp-2 min-h-10 whitespace-pre-line text-xs leading-5 text-muted-foreground">
              {field.description || "填写标题和规则后，将作为本次脱敏字段参与处理。"}
            </div>
          </div>
        </CollapsibleTrigger>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => onRemove(field.id)}
          disabled={disabled}
          tooltip="删除自定义字段"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      <CollapsibleContent>
        <div className="space-y-3 p-4">
          <div className="space-y-2">
            <Label htmlFor={`${field.id}-title`}>title 标题</Label>
            <Input
              id={`${field.id}-title`}
              value={field.title}
              onChange={(event) => onUpdate(field.id, { title: event.target.value })}
              placeholder="如：地址与住址信息"
              disabled={disabled}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${field.id}-description`}>详细说明</Label>
            <Textarea
              id={`${field.id}-description`}
              value={field.description}
              onChange={(event) => onUpdate(field.id, { description: event.target.value })}
              placeholder={"* 触发关键词：住、住址、地址、联系地址、住所地。\n* 处理方式：保留关键词与分隔符，其后内容整体替换为“xxxxxxxx”。"}
              disabled={disabled}
              className="min-h-36"
            />
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function DocumentDesensitizationConfigView({
  value,
  onChange,
  disabled = false,
}: DocumentDesensitizationConfigProps) {
  const activeCustomFields = getActiveCustomDesensitizationFields(value)
  const enabledTitles = getConfiguredFieldTitles(value)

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

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="grid w-full gap-6 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="space-y-6 self-start xl:sticky xl:top-8">
          <section className="rounded-2xl border bg-card p-4 shadow-sm">
            <div className="grid gap-3">
              <Button type="button" size="sm" variant="outline" className="justify-start" onClick={addCustomField} disabled={disabled}>
                <Plus className="h-4 w-4" />
                新增字段
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="space-y-4">
              <div className="space-y-2">
                <h1 className="text-3xl font-semibold tracking-tight">文档脱敏</h1>
                <p className="text-sm leading-6 text-muted-foreground">
                  选择并编辑默认字段。配置保存后，在材料列表右键文件选择“文档脱敏”即可直接运行。
                </p>
              </div>
              <div className="divide-y rounded-xl bg-muted/30 px-4">
                <div className="flex items-center justify-between gap-4 py-3 text-sm">
                  <span className="text-muted-foreground">启用字段</span>
                  <span className="font-medium text-foreground">{enabledTitles.length}</span>
                </div>
                <div className="flex items-center justify-between gap-4 py-3 text-sm">
                  <span className="text-muted-foreground">常见字段</span>
                  <span className="font-medium text-foreground">
                    {value.selectedFieldIds.length}/{DESENSITIZATION_FIELD_DEFINITIONS.length}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-3 text-sm">
                  <span className="text-muted-foreground">自定义字段</span>
                  <span className="font-medium text-foreground">{activeCustomFields.length}</span>
                </div>
              </div>
            </div>
          </section>
        </div>

        <div className="min-w-0 space-y-6">
          <section className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold">字段配置</h2>
              <p className="text-sm text-muted-foreground">
                字段采用折叠块展示；展开后可编辑标题与详细规则。
              </p>
            </div>
          </section>

          <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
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
            {value.customFields.map((field, index) => (
              <CustomFieldCard
                key={field.id}
                field={field}
                index={index}
                disabled={disabled}
                onUpdate={updateCustomField}
                onRemove={removeCustomField}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
