import type { ChatMessage } from "@/lib/llm-client"

export type DesensitizationFieldId =
  | "company_name"
  | "unified_credit_code"
  | "personal_name"
  | "id_number"
  | "phone_number"
  | "birth_date"
  | "address"
  | "case_number"
  | "document_number"
  | "bill_number"

export interface DesensitizationFieldDefinition {
  id: DesensitizationFieldId
  title: string
  description: string
}

export interface CustomDesensitizationField {
  id: string
  title: string
  description: string
  enabled?: boolean
}

export interface EditableDesensitizationField {
  title: string
  description: string
}

export interface DocumentDesensitizationConfig {
  selectedFieldIds: DesensitizationFieldId[]
  fieldOverrides?: Partial<Record<DesensitizationFieldId, EditableDesensitizationField>>
  customFields: CustomDesensitizationField[]
}

export interface DocumentDesensitizationFieldResult {
  title: string
  count: number
  notes: string
}

export interface DocumentDesensitizationResult {
  redactedMarkdown: string
  replacementCount: number
  fields: DocumentDesensitizationFieldResult[]
  summary: string
  organizedSourcePath?: string
  organizedSourceReused?: boolean
  outputPath?: string
  durationMs?: number
}

export interface PreviouslyIdentifiedEntities {
  persons: string[]
  companies: string[]
  customByFieldId: Record<string, string[]>
}

export interface DocumentDesensitizationPromptOptions {
  chunkIndex?: number
  chunkTotal?: number
  previouslyIdentified?: PreviouslyIdentifiedEntities
}

export const DESENSITIZATION_FIELD_DEFINITIONS: DesensitizationFieldDefinition[] = [
  {
    id: "company_name",
    title: "公司信息",
    description: [
      "识别以“公司/分公司/分行/有限公司/有限责任公司”等结尾的组织名称。",
      "保留地名前缀和“公司”二字，其余主体名称按同一文档内首次出现顺序映射为 A/B/C。",
      "示例：深圳市张三工程有限公司 -> 深圳A公司；深圳李四发展有限公司 -> 深圳B公司。",
      "非公司类机关、法院、鉴定所等机构名称通常不做公司化处理，除非同时具备公司特征。",
    ].join("\n"),
  },
  {
    id: "unified_credit_code",
    title: "统一社会信用代码",
    description: "匹配 18 位大写字母与数字组合，整体替换为“xxxxxxxx”。",
  },
  {
    id: "personal_name",
    title: "姓名",
    description: [
      "识别自然人姓名，保留姓氏并将名字统一替换为“某”。",
      "示例：张三 -> 张某；李四 -> 李某。",
      "如遇难以识别的人名，在统计说明中标注需人工确认。",
    ].join("\n"),
  },
  {
    id: "id_number",
    title: "身份证号",
    description: "匹配 18 位身份证号码，通常出现在“身份证/身份证号”之后；整体替换为“xxxxxxxx”。",
  },
  {
    id: "phone_number",
    title: "电话号码",
    description: "匹配 11 位手机号，统一替换为“xxxxxxxx”。",
  },
  {
    id: "birth_date",
    title: "出生日期",
    description: "匹配“YYYY年M月D日出生”“YYYY年MM月DD日出生”等表述，将日期部分替换为“xxxxxxxx”，保留“出生”字样。",
  },
  {
    id: "address",
    title: "地址与住址信息",
    description: [
      "触发关键词：住、住址、地址、联系地址、住所地。",
      "保留关键词与分隔符，其后内容整体替换为“xxxxxxxx”。",
      "示例：住所地：福建省厦门市... -> 住所地：xxxxxxxx。",
    ].join("\n"),
  },
  {
    id: "case_number",
    title: "案号",
    description: [
      "识别形如“（YYYY）……号”或“(YYYY)……号”的案号。",
      "将年份括号与“号”之间的全部内容替换为 8 个星号“********”。",
      "示例：（2011）深福法民二初字第0000号 -> （2011）********号。",
    ].join("\n"),
  },
  {
    id: "document_number",
    title: "文书/评估/裁定等文号",
    description: "凡符合“（YYYY）……号/第……号”模式，参照案号处理为“（YYYY）********号/第********号”。",
  },
  {
    id: "bill_number",
    title: "票据/汇票编号",
    description: [
      "识别“编号为123456...号的汇票/票据/支票”等表述。",
      "将“编号为”与“号”之间的连续编号整体替换为“******号”。",
      "示例：编号为0000000000000000号的汇票 -> 编号为******号的汇票。",
    ].join("\n"),
  },
]

export const DESENSITIZATION_FIELD_LABELS: Record<DesensitizationFieldId, string> =
  Object.fromEntries(
    DESENSITIZATION_FIELD_DEFINITIONS.map((field) => [field.id, field.title]),
  ) as Record<DesensitizationFieldId, string>

export const DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG: DocumentDesensitizationConfig = {
  selectedFieldIds: DESENSITIZATION_FIELD_DEFINITIONS.map((field) => field.id),
  fieldOverrides: {},
  customFields: [],
}

export function getEditableDesensitizationField(
  fieldId: DesensitizationFieldId,
  config: DocumentDesensitizationConfig,
): DesensitizationFieldDefinition {
  const baseField = DESENSITIZATION_FIELD_DEFINITIONS.find((field) => field.id === fieldId)
  const override = config.fieldOverrides?.[fieldId]

  if (!baseField) {
    return {
      id: fieldId,
      title: override?.title.trim() || DESENSITIZATION_FIELD_LABELS[fieldId] || fieldId,
      description: override?.description.trim() || "",
    }
  }

  return {
    ...baseField,
    title: override?.title.trim() || baseField.title,
    description: override?.description.trim() || baseField.description,
  }
}

export function getSelectedDesensitizationFields(
  config: DocumentDesensitizationConfig,
): DesensitizationFieldDefinition[] {
  const selected = new Set(config.selectedFieldIds)
  return DESENSITIZATION_FIELD_DEFINITIONS
    .filter((field) => selected.has(field.id))
    .map((field) => getEditableDesensitizationField(field.id, config))
}

export function getActiveCustomDesensitizationFields(
  config: DocumentDesensitizationConfig,
): CustomDesensitizationField[] {
  return config.customFields
    .map((field) => ({
      ...field,
      title: field.title.trim(),
      description: field.description.trim(),
    }))
    .filter((field) => field.enabled !== false && field.title && field.description)
}

export function validateDocumentDesensitizationConfig(
  config: DocumentDesensitizationConfig,
): string | null {
  const hasPresetFields = config.selectedFieldIds.length > 0
  const hasCustomFields = getActiveCustomDesensitizationFields(config).length > 0

  if (!hasPresetFields && !hasCustomFields) {
    return "请至少选择一个脱敏字段或填写一个自定义脱敏字段。"
  }

  return null
}

function buildEntityFieldRules(config: DocumentDesensitizationConfig) {
  const entityFieldIds = new Set<DesensitizationFieldId>([
    "personal_name",
    "company_name",
    "address",
  ])

  return getSelectedDesensitizationFields(config)
    .filter((field) => entityFieldIds.has(field.id))
    .map((field, index) => [`${index + 1}. ${field.title}`, field.description].join("\n"))
    .join("\n\n")
}

function buildCustomFieldRules(config: DocumentDesensitizationConfig) {
  const customFields = getActiveCustomDesensitizationFields(config)
  if (customFields.length === 0) {
    return "[]"
  }

  return JSON.stringify(
    customFields.map((field) => ({
      id: field.id,
      title: field.title,
      description: field.description,
    })),
    null,
    2,
  )
}

function buildRequestedEntityKeys(config: DocumentDesensitizationConfig): string[] {
  const selected = new Set(config.selectedFieldIds)
  const keys: string[] = []

  if (selected.has("personal_name")) {
    keys.push("persons")
  }
  if (selected.has("company_name")) {
    keys.push("companies")
  }
  if (selected.has("address")) {
    keys.push("addresses")
  }
  if (getActiveCustomDesensitizationFields(config).length > 0) {
    keys.push("customMatches")
  }

  return keys
}

function buildEntitySchema(config: DocumentDesensitizationConfig): string {
  const selected = new Set(config.selectedFieldIds)
  const lines = ["{"]

  if (selected.has("personal_name")) {
    lines.push('  "persons": ["原文中出现的姓名精确子串"],')
  }
  if (selected.has("company_name")) {
    lines.push(
      '  "companies": [',
      '    { "fullName": "原文出现的完整公司名称", "prefix": "可保留的地名前缀（可空）", "aliases": ["同一主体的其它原文写法，可空"] }',
      "  ],",
    )
  }
  if (selected.has("address")) {
    lines.push(
      '  "addresses": [',
      '    { "keyword": "住|住址|地址|联系地址|住所地", "value": "关键词后到段尾/换行前的实际值" }',
      "  ],",
    )
  }
  if (getActiveCustomDesensitizationFields(config).length > 0) {
    lines.push(
      '  "customMatches": [',
      '    {',
      '      "fieldId": "用户在 customFields 中定义的 id",',
      '      "matches": [',
      '        { "original": "原文中的精确子串", "replacement": "按用户描述应替换为的字符串" }',
      "      ]",
      "    }",
      "  ],",
    )
  }

  lines.push(
    '  "notes": "需人工确认的说明，可空",',
    '  "needsHumanReview": ["string"]',
    "}",
  )

  return lines.join("\n")
}

export function getConfiguredFieldTitles(config: DocumentDesensitizationConfig): string[] {
  return [
    ...getSelectedDesensitizationFields(config).map((field) => field.title),
    ...getActiveCustomDesensitizationFields(config).map((field) => field.title),
  ].filter(Boolean)
}

export function buildDocumentDesensitizationEntityMessages(
  fileLabel: string,
  sourceMarkdown: string,
  config: DocumentDesensitizationConfig,
  options: DocumentDesensitizationPromptOptions = {},
): ChatMessage[] {
  const isChunked = (
    typeof options.chunkIndex === "number"
    && typeof options.chunkTotal === "number"
    && options.chunkTotal > 1
  )
  const requestedKeys = buildRequestedEntityKeys(config)

  return [
    {
      role: "system",
      content: [
        "你是法律文档敏感实体抽取助手。",
        "你的任务是识别当前正文中的敏感实体，只返回小 JSON，不要重写、整理或复述原文。",
        "严格按用户启用的字段处理；未启用字段不得输出对应 key，也不得自行扩展脱敏类型。",
        "所有 persons/fullName/value/original 必须是当前正文中真实出现过的精确连续子串，不允许改写、重排、补全或标准化。",
        "公司主体如存在明确简称、别名或同一主体多种写法，可在 aliases 中列出当前正文出现过的精确子串；无法确认同一主体时不要合并，并写入 needsHumanReview。",
        "地址只抽取关键词后的实际值，不要包含关键词和分隔符。",
        "自定义字段必须依据用户提供的 title 和 description 判断，并返回 original 到 replacement 的精确替换对。",
        "输出必须是一个 JSON 对象，不要输出 Markdown 标题、解释、代码围栏或额外文字。",
        `本次允许输出的实体 key：${requestedKeys.length > 0 ? requestedKeys.join(", ") : "无"}`,
        "JSON schema:",
        buildEntitySchema(config),
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `文件：${fileLabel}`,
        ...(isChunked ? [`当前分块：${options.chunkIndex}/${options.chunkTotal}`] : []),
        "启用的语义抽取字段规则：",
        buildEntityFieldRules(config) || "无",
        "启用的自定义字段：",
        buildCustomFieldRules(config),
        "此前分块已识别实体，用于保持同一文档内映射一致：",
        JSON.stringify(
          options.previouslyIdentified ?? { persons: [], companies: [], customByFieldId: {} },
          null,
          2,
        ),
        "待抽取正文如下：",
        sourceMarkdown,
      ].join("\n\n"),
    },
  ]
}
