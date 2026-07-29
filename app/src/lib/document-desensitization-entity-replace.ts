import {
  getActiveCustomDesensitizationFields,
  getEditableDesensitizationField,
  type DesensitizationFieldId,
  type DocumentDesensitizationConfig,
  type PreviouslyIdentifiedEntities,
} from "@/lib/document-desensitization-prompts"
import { estimateTextTokens } from "@/lib/llm-context-budget"

export interface ExtractedCompanyEntity {
  fullName: string
  prefix?: string
  aliases?: string[]
}

export interface ExtractedAddressEntity {
  keyword: string
  value: string
}

export interface ExtractedCustomMatch {
  original: string
  replacement: string
}

export interface ExtractedCustomFieldMatches {
  fieldId: string
  matches: ExtractedCustomMatch[]
}

export interface DocumentDesensitizationEntities {
  persons: string[]
  companies: ExtractedCompanyEntity[]
  addresses: ExtractedAddressEntity[]
  customMatches: ExtractedCustomFieldMatches[]
  notes: string
  needsHumanReview: string[]
}

export type ReplacementFieldKey = `preset:${DesensitizationFieldId}` | `custom:${string}`

export interface ReplacementFieldStatUpdate {
  fieldKey: ReplacementFieldKey
  title: string
  count: number
  notes: string
}

export interface ReplacementResult {
  text: string
  count: number
  fieldStats: ReplacementFieldStatUpdate[]
  notes: string[]
}

export interface DocumentDesensitizationReplacementRegistry {
  personReplacements: Map<string, string>
  companyLetters: Map<string, string>
  companyAliases: Map<string, string>
  companyReplacements: Map<string, string>
  companyConflictNotes: Set<string>
  customByFieldId: Map<string, Set<string>>
  nextCompanyIndex: number
}

interface ReplacementCandidate {
  start: number
  end: number
  replacement: string
  fieldKey: ReplacementFieldKey
  title: string
  priority: number
  original: string
}

const REGEX_FIELD_IDS = new Set<DesensitizationFieldId>([
  "unified_credit_code",
  "id_number",
  "phone_number",
  "birth_date",
  "case_number",
  "document_number",
  "bill_number",
])

const ENTITY_FIELD_IDS = new Set<DesensitizationFieldId>([
  "personal_name",
  "company_name",
  "address",
])

const COMMON_SINGLE_SURNAMES = new Set(
  "赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣邓郁单杭洪包诸左石崔吉龚程邢裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲台从鄂索咸籍赖卓蔺屠蒙池乔阳胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍桑桂濮牛寿通边扈燕冀浦尚农温别庄晏柴瞿阎连习容向古易廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公"
    .split(""),
)

const COMPOUND_SURNAMES = [
  "欧阳",
  "太史",
  "端木",
  "上官",
  "司马",
  "东方",
  "独孤",
  "南宫",
  "万俟",
  "闻人",
  "夏侯",
  "诸葛",
  "尉迟",
  "公羊",
  "赫连",
  "澹台",
  "皇甫",
  "宗政",
  "濮阳",
  "公冶",
  "太叔",
  "申屠",
  "公孙",
  "慕容",
  "仲孙",
  "钟离",
  "长孙",
  "宇文",
  "司徒",
  "鲜于",
  "司空",
  "闾丘",
  "子车",
  "亓官",
  "司寇",
  "巫马",
  "公西",
  "颛孙",
  "壤驷",
  "公良",
  "漆雕",
  "乐正",
  "宰父",
  "谷梁",
  "拓跋",
  "夹谷",
  "轩辕",
  "令狐",
  "段干",
  "百里",
  "呼延",
  "东郭",
  "南门",
  "羊舌",
  "微生",
  "公户",
  "公玉",
  "公仪",
  "梁丘",
  "公仲",
  "公上",
  "公门",
  "公山",
  "公坚",
  "左丘",
  "公伯",
  "西门",
  "公祖",
  "第五",
  "公乘",
  "贯丘",
  "公皙",
  "南荣",
  "东里",
  "东宫",
  "仲长",
  "子书",
  "子桑",
  "即墨",
  "达奚",
  "褚师",
]

function presetFieldKey(fieldId: DesensitizationFieldId): ReplacementFieldKey {
  return `preset:${fieldId}`
}

function customFieldKey(fieldId: string): ReplacementFieldKey {
  return `custom:${fieldId}`
}

function addNote(notes: Map<ReplacementFieldKey, Set<string>>, fieldKey: ReplacementFieldKey, note: string) {
  const trimmed = note.trim()
  if (!trimmed) {
    return
  }

  const values = notes.get(fieldKey) ?? new Set<string>()
  values.add(trimmed)
  notes.set(fieldKey, values)
}

function fieldTitle(config: DocumentDesensitizationConfig, fieldId: DesensitizationFieldId) {
  return getEditableDesensitizationField(fieldId, config).title
}

function isSelected(config: DocumentDesensitizationConfig, fieldId: DesensitizationFieldId) {
  return config.selectedFieldIds.includes(fieldId)
}

function hasNearbyKeyword(
  text: string,
  start: number,
  end: number,
  keywords: string[],
  windowChars: number,
) {
  const lineStart = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1
  const nextLineBreak = text.indexOf("\n", end)
  const lineEnd = nextLineBreak >= 0 ? nextLineBreak : text.length
  const context = [
    text.slice(Math.max(lineStart, start - windowChars), start),
    text.slice(end, Math.min(lineEnd, end + windowChars)),
  ].join("")

  return keywords.some((keyword) => context.includes(keyword))
}

function pushCandidate(
  candidates: ReplacementCandidate[],
  candidate: ReplacementCandidate,
) {
  if (candidate.end <= candidate.start || candidate.replacement === candidate.original) {
    return
  }

  candidates.push(candidate)
}

function collectRegexCandidates(
  text: string,
  regex: RegExp,
  options: {
    fieldKey: ReplacementFieldKey
    title: string
    priority: number
    replacement: (match: RegExpMatchArray) => string
    accept?: (match: RegExpMatchArray, start: number, end: number) => boolean
  },
  candidates: ReplacementCandidate[],
) {
  for (const match of text.matchAll(regex)) {
    const original = match[0]
    const start = match.index
    if (typeof start !== "number" || !original) {
      continue
    }

    const end = start + original.length
    if (options.accept && !options.accept(match, start, end)) {
      continue
    }

    pushCandidate(candidates, {
      start,
      end,
      original,
      replacement: options.replacement(match),
      fieldKey: options.fieldKey,
      title: options.title,
      priority: options.priority,
    })
  }
}

function findOccurrences(text: string, original: string) {
  const occurrences: Array<{ start: number; end: number }> = []
  if (!original) {
    return occurrences
  }

  let cursor = 0
  while (cursor < text.length) {
    const start = text.indexOf(original, cursor)
    if (start < 0) {
      break
    }

    occurrences.push({ start, end: start + original.length })
    cursor = start + Math.max(1, original.length)
  }

  return occurrences
}

function collectExactCandidates(
  text: string,
  original: string,
  replacement: string,
  options: {
    fieldKey: ReplacementFieldKey
    title: string
    priority: number
  },
  candidates: ReplacementCandidate[],
  notes: Map<ReplacementFieldKey, Set<string>>,
) {
  const trimmedOriginal = original.trim()
  if (!trimmedOriginal) {
    return
  }

  const occurrences = findOccurrences(text, trimmedOriginal)
  if (occurrences.length === 0) {
    addNote(notes, options.fieldKey, `模型返回的子串未在当前分块出现：${trimmedOriginal}`)
    return
  }

  for (const occurrence of occurrences) {
    pushCandidate(candidates, {
      ...occurrence,
      original: trimmedOriginal,
      replacement,
      fieldKey: options.fieldKey,
      title: options.title,
      priority: options.priority,
    })
  }
}

function overlaps(
  candidate: ReplacementCandidate,
  accepted: ReplacementCandidate[],
) {
  return accepted.some((item) => candidate.start < item.end && candidate.end > item.start)
}

function applyCandidates(
  text: string,
  candidates: ReplacementCandidate[],
  initialNotes: Map<ReplacementFieldKey, Set<string>> = new Map(),
): ReplacementResult {
  const accepted: ReplacementCandidate[] = []
  const counts = new Map<ReplacementFieldKey, number>()
  const titles = new Map<ReplacementFieldKey, string>()
  const notes = new Map<ReplacementFieldKey, Set<string>>(initialNotes)

  const sorted = [...candidates].sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority
    }
    if (a.start !== b.start) {
      return a.start - b.start
    }
    return (b.end - b.start) - (a.end - a.start)
  })

  for (const candidate of sorted) {
    titles.set(candidate.fieldKey, candidate.title)
    if (overlaps(candidate, accepted)) {
      addNote(notes, candidate.fieldKey, `已跳过重叠替换：${candidate.original}`)
      continue
    }

    accepted.push(candidate)
    counts.set(candidate.fieldKey, (counts.get(candidate.fieldKey) ?? 0) + 1)
  }

  let nextText = text
  for (const candidate of [...accepted].sort((a, b) => b.start - a.start)) {
    nextText = `${nextText.slice(0, candidate.start)}${candidate.replacement}${nextText.slice(candidate.end)}`
  }

  const statKeys = new Set<ReplacementFieldKey>([
    ...titles.keys(),
    ...counts.keys(),
    ...notes.keys(),
  ])
  const fieldStats: ReplacementFieldStatUpdate[] = [...statKeys].map((fieldKey) => ({
    fieldKey,
    title: titles.get(fieldKey) ?? fieldKey,
    count: counts.get(fieldKey) ?? 0,
    notes: [...(notes.get(fieldKey) ?? [])].join("；"),
  }))

  return {
    text: nextText,
    count: accepted.length,
    fieldStats,
    notes: [...notes.values()].flatMap((items) => [...items]),
  }
}

function collectBracketNumberCandidates(
  text: string,
  config: DocumentDesensitizationConfig,
  fieldId: "case_number" | "document_number",
  priority: number,
  candidates: ReplacementCandidate[],
) {
  const key = presetFieldKey(fieldId)
  const title = fieldTitle(config, fieldId)

  collectRegexCandidates(
    text,
    /([（(]\d{4}[）)])([^号\n\r]{1,120}?)号/g,
    {
      fieldKey: key,
      title,
      priority,
      replacement: (match) => `${match[1]}********号`,
    },
    candidates,
  )
}

function collectDocumentSerialCandidates(
  text: string,
  config: DocumentDesensitizationConfig,
  candidates: ReplacementCandidate[],
) {
  collectRegexCandidates(
    text,
    /第([^号\n\r]{2,120}?)号/g,
    {
      fieldKey: presetFieldKey("document_number"),
      title: fieldTitle(config, "document_number"),
      priority: 2,
      replacement: () => "第********号",
      accept: (match) => !/^\*+$/.test(match[1] ?? ""),
    },
    candidates,
  )
}

export function applyRegexFields(
  text: string,
  config: DocumentDesensitizationConfig,
): ReplacementResult {
  const candidates: ReplacementCandidate[] = []

  if (isSelected(config, "unified_credit_code")) {
    collectRegexCandidates(
      text,
      /(?<![0-9A-Za-z])[0-9A-Z]{18}(?![0-9A-Za-z])/g,
      {
        fieldKey: presetFieldKey("unified_credit_code"),
        title: fieldTitle(config, "unified_credit_code"),
        priority: 0,
        replacement: () => "xxxxxxxx",
        accept: (_match, start, end) => hasNearbyKeyword(
          text,
          start,
          end,
          ["统一社会信用代码", "社会信用代码", "信用代码", "统一信用代码", "营业执照注册号", "注册号"],
          32,
        ),
      },
      candidates,
    )
  }

  if (isSelected(config, "id_number")) {
    collectRegexCandidates(
      text,
      /(?<![0-9A-Za-z])\d{6}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g,
      {
        fieldKey: presetFieldKey("id_number"),
        title: fieldTitle(config, "id_number"),
        priority: 0,
        replacement: () => "xxxxxxxx",
      },
      candidates,
    )
  }

  if (isSelected(config, "phone_number")) {
    collectRegexCandidates(
      text,
      /(?<!\d)1[3-9]\d{9}(?!\d)/g,
      {
        fieldKey: presetFieldKey("phone_number"),
        title: fieldTitle(config, "phone_number"),
        priority: 0,
        replacement: () => "xxxxxxxx",
      },
      candidates,
    )
  }

  if (isSelected(config, "birth_date")) {
    collectRegexCandidates(
      text,
      /\d{4}年\d{1,2}月\d{1,2}日(?=出生)/g,
      {
        fieldKey: presetFieldKey("birth_date"),
        title: fieldTitle(config, "birth_date"),
        priority: 0,
        replacement: () => "xxxxxxxx",
      },
      candidates,
    )
  }

  if (isSelected(config, "bill_number")) {
    collectRegexCandidates(
      text,
      /(编号为)\d{6,}(号)/g,
      {
        fieldKey: presetFieldKey("bill_number"),
        title: fieldTitle(config, "bill_number"),
        priority: 0,
        replacement: (match) => `${match[1]}******${match[2]}`,
      },
      candidates,
    )
  }

  if (isSelected(config, "case_number")) {
    collectBracketNumberCandidates(text, config, "case_number", 1, candidates)
  }

  if (isSelected(config, "document_number")) {
    collectBracketNumberCandidates(text, config, "document_number", 2, candidates)
    collectDocumentSerialCandidates(text, config, candidates)
  }

  return applyCandidates(text, candidates)
}

function buildPersonReplacement(name: string) {
  const normalized = name.trim()
  if (!/^[\u4e00-\u9fa5]{2,4}$/.test(normalized)) {
    return null
  }

  const compoundSurname = COMPOUND_SURNAMES.find((surname) => normalized.startsWith(surname))
  if (compoundSurname) {
    return normalized.length > compoundSurname.length ? `${compoundSurname}某` : null
  }

  const surname = normalized[0]
  if (COMMON_SINGLE_SURNAMES.has(surname) && normalized.length >= 2) {
    return `${surname}某`
  }

  return null
}

function companyLetterForIndex(index: number) {
  let value = index
  let label = ""

  do {
    label = String.fromCharCode(65 + (value % 26)) + label
    value = Math.floor(value / 26) - 1
  } while (value >= 0)

  return label
}

function inferCompanyPrefix(fullName: string, explicitPrefix: string | undefined) {
  const prefix = explicitPrefix?.trim()
  if (prefix && fullName.startsWith(prefix)) {
    return prefix
  }

  const match = fullName.match(/^([\u4e00-\u9fa5]{2,10}?(?:自治区|自治州|地区|省|市|区|县))/)
  return match?.[1] ?? ""
}

function registerCompany(
  registry: DocumentDesensitizationReplacementRegistry,
  company: ExtractedCompanyEntity,
): { replacement: string; conflictNote?: string } {
  const fullName = company.fullName.trim()
  const aliases = (company.aliases ?? []).map((alias) => alias.trim()).filter(Boolean)
  const knownCanonical = [fullName, ...aliases]
    .map((name) => registry.companyAliases.get(name))
    .find((name): name is string => Boolean(name))
  const canonical = knownCanonical ?? fullName

  if (!registry.companyLetters.has(canonical)) {
    registry.companyLetters.set(canonical, companyLetterForIndex(registry.nextCompanyIndex))
    registry.nextCompanyIndex += 1
  }

  registry.companyAliases.set(fullName, canonical)
  for (const alias of aliases) {
    registry.companyAliases.set(alias, canonical)
  }

  const letter = registry.companyLetters.get(canonical) ?? "A"
  const prefix = inferCompanyPrefix(fullName, company.prefix)
  const candidateReplacement = `${prefix}${letter}公司`
  const existingReplacement = registry.companyReplacements.get(canonical)
  if (!existingReplacement) {
    registry.companyReplacements.set(canonical, candidateReplacement)
    return { replacement: candidateReplacement }
  }

  if (candidateReplacement && candidateReplacement !== existingReplacement) {
    const candidates = [...new Set([existingReplacement, candidateReplacement])].slice(0, 5)
    const note = `实体『${canonical}』在分块抽取时出现了多个化名：[${candidates.join(", ")}]。已统一为『${existingReplacement}』。请确认无误。`
    registry.companyConflictNotes.add(note)
    return { replacement: existingReplacement, conflictNote: note }
  }

  return { replacement: existingReplacement }
}

function collectAddressCandidates(
  text: string,
  entities: ExtractedAddressEntity[],
  config: DocumentDesensitizationConfig,
  candidates: ReplacementCandidate[],
  notes: Map<ReplacementFieldKey, Set<string>>,
) {
  const fieldKey = presetFieldKey("address")
  const title = fieldTitle(config, "address")

  for (const address of entities) {
    const keyword = address.keyword.trim()
    const value = address.value.trim()
    if (!keyword || !value) {
      continue
    }

    const occurrences = findOccurrences(text, value)
    if (occurrences.length === 0) {
      addNote(notes, fieldKey, `模型返回的地址值未在当前分块出现：${value}`)
      continue
    }

    for (const occurrence of occurrences) {
      const lineStart = text.lastIndexOf("\n", Math.max(0, occurrence.start - 1)) + 1
      const beforeValue = text.slice(lineStart, occurrence.start)
      if (!beforeValue.includes(keyword)) {
        addNote(notes, fieldKey, `已跳过缺少地址关键词上下文的值：${value}`)
        continue
      }

      pushCandidate(candidates, {
        ...occurrence,
        original: value,
        replacement: "xxxxxxxx",
        fieldKey,
        title,
        priority: 20,
      })
    }
  }
}

export function createDocumentDesensitizationRegistry(): DocumentDesensitizationReplacementRegistry {
  return {
    personReplacements: new Map(),
    companyLetters: new Map(),
    companyAliases: new Map(),
    companyReplacements: new Map(),
    companyConflictNotes: new Set(),
    customByFieldId: new Map(),
    nextCompanyIndex: 0,
  }
}

export function snapshotDocumentDesensitizationRegistry(
  registry: DocumentDesensitizationReplacementRegistry,
  maxEstimatedTokens = Number.POSITIVE_INFINITY,
): PreviouslyIdentifiedEntities {
  const snapshot: PreviouslyIdentifiedEntities = {
    persons: [],
    companies: [],
    customByFieldId: {},
  }
  const fits = () => estimateTextTokens(JSON.stringify(snapshot)) <= maxEstimatedTokens

  for (const company of [...registry.companyAliases.keys()].reverse()) {
    snapshot.companies.unshift(company)
    if (!fits()) {
      snapshot.companies.shift()
      break
    }
  }
  for (const person of [...registry.personReplacements.keys()].reverse()) {
    snapshot.persons.unshift(person)
    if (!fits()) {
      snapshot.persons.shift()
      break
    }
  }
  for (const [fieldId, values] of [...registry.customByFieldId.entries()].reverse()) {
    const selected: string[] = []
    snapshot.customByFieldId[fieldId] = selected
    for (const value of [...values].reverse()) {
      selected.unshift(value)
      if (!fits()) {
        selected.shift()
        break
      }
    }
    if (selected.length === 0) delete snapshot.customByFieldId[fieldId]
  }

  return snapshot
}

export function hasEntityExtractionWork(config: DocumentDesensitizationConfig): boolean {
  return (
    config.selectedFieldIds.some((fieldId) => ENTITY_FIELD_IDS.has(fieldId))
    || getActiveCustomDesensitizationFields(config).length > 0
  )
}

export function applyLocalEntityReplacements(
  text: string,
  entities: DocumentDesensitizationEntities,
  registry: DocumentDesensitizationReplacementRegistry,
  config: DocumentDesensitizationConfig,
): ReplacementResult {
  const candidates: ReplacementCandidate[] = []
  const notes = new Map<ReplacementFieldKey, Set<string>>()

  if (isSelected(config, "company_name")) {
    const fieldKey = presetFieldKey("company_name")
    const title = fieldTitle(config, "company_name")

    for (const company of entities.companies) {
      const fullName = company.fullName.trim()
      if (!fullName) {
        continue
      }

      const { replacement, conflictNote } = registerCompany(registry, company)
      if (conflictNote) {
        addNote(notes, fieldKey, conflictNote)
      }
      collectExactCandidates(
        text,
        fullName,
        replacement,
        { fieldKey, title, priority: 20 },
        candidates,
        notes,
      )

      for (const alias of company.aliases ?? []) {
        collectExactCandidates(
          text,
          alias,
          replacement,
          { fieldKey, title, priority: 20 },
          candidates,
          notes,
        )
      }
    }
  }

  if (isSelected(config, "address")) {
    collectAddressCandidates(text, entities.addresses, config, candidates, notes)
  }

  if (isSelected(config, "personal_name")) {
    const fieldKey = presetFieldKey("personal_name")
    const title = fieldTitle(config, "personal_name")

    for (const person of entities.persons) {
      const name = person.trim()
      if (!name) {
        continue
      }

      const replacement = registry.personReplacements.get(name) ?? buildPersonReplacement(name)
      if (!replacement) {
        addNote(notes, fieldKey, `疑似姓名未自动替换，需人工确认：${name}`)
        continue
      }

      registry.personReplacements.set(name, replacement)
      collectExactCandidates(
        text,
        name,
        replacement,
        { fieldKey, title, priority: 25 },
        candidates,
        notes,
      )
    }
  }

  const activeCustomFields = new Map(
    getActiveCustomDesensitizationFields(config).map((field) => [field.id, field]),
  )
  for (const customField of entities.customMatches) {
    const activeField = activeCustomFields.get(customField.fieldId)
    if (!activeField) {
      continue
    }

    const fieldKey = customFieldKey(activeField.id)
    for (const match of customField.matches) {
      const replacement = match.replacement.trim() || "xxxxxxxx"
      collectExactCandidates(
        text,
        match.original,
        replacement,
        { fieldKey, title: activeField.title, priority: 30 },
        candidates,
        notes,
      )

      if (match.original.trim()) {
        const values = registry.customByFieldId.get(activeField.id) ?? new Set<string>()
        values.add(match.original.trim())
        registry.customByFieldId.set(activeField.id, values)
      }
    }
  }

  if (entities.notes) {
    for (const fieldId of config.selectedFieldIds) {
      if (ENTITY_FIELD_IDS.has(fieldId)) {
        addNote(notes, presetFieldKey(fieldId), entities.notes)
      }
    }
  }

  for (const reviewNote of entities.needsHumanReview) {
    const targetField = isSelected(config, "personal_name")
      ? presetFieldKey("personal_name")
      : isSelected(config, "company_name")
        ? presetFieldKey("company_name")
        : isSelected(config, "address")
          ? presetFieldKey("address")
          : null
    if (targetField) {
      addNote(notes, targetField, reviewNote)
    }
  }

  return applyCandidates(text, candidates, notes)
}

export function getRegexDesensitizationFieldIds() {
  return [...REGEX_FIELD_IDS]
}
