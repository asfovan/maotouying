import type { PkulawMcpCallResult, PkulawMcpToolName } from "@/commands/pkulaw-mcp"
import type { PkulawNormalizedResult, PkulawResultItem } from "@/lib/pkulaw-mcp-types"

const ARRAY_KEYS = [
  "items",
  "Items",
  "list",
  "List",
  "records",
  "Records",
  "rows",
  "Rows",
  "results",
  "Results",
  "result",
  "Result",
  "data",
  "Data",
  "laws",
  "Laws",
  "cases",
  "Cases",
  "articles",
  "Articles",
  "content",
  "Content",
] as const

const TOTAL_KEYS = [
  "total",
  "Total",
  "totalCount",
  "TotalCount",
  "recordCount",
  "RecordCount",
  "count",
  "Count",
] as const

const TITLE_KEYS = [
  "title",
  "Title",
  "name",
  "Name",
  "case_name",
  "caseName",
  "CaseName",
  "case_title",
  "caseTitle",
  "CaseTitle",
  "law_name",
  "lawName",
  "LawName",
  "law_title",
  "lawTitle",
  "LawTitle",
  "法规名称",
  "法规标题",
  "案件名称",
  "案件标题",
  "标题",
] as const

const SUBTITLE_KEYS = [
  "case_number",
  "caseNumber",
  "CaseNumber",
  "case_no",
  "caseNo",
  "CaseNo",
  "CaseNO",
  "anhao",
  "Anhao",
  "caseFlag",
  "CaseFlag",
  "case_flag",
  "article_number",
  "articleNumber",
  "ArticleNumber",
  "number",
  "Number",
  "tiao_num",
  "tiaoNum",
  "TiaoNum",
  "案号",
  "条号",
] as const

const EXCERPT_KEYS = [
  "summary",
  "Summary",
  "abstract",
  "Abstract",
  "snippet",
  "Snippet",
  "excerpt",
  "Excerpt",
  "reason",
  "Reason",
  "disputed_issues",
  "disputedIssues",
  "DisputedIssues",
  "judgment_reason",
  "judgmentReason",
  "JudgmentReason",
  "裁判要旨",
  "争议焦点",
  "裁判理由",
] as const

const CONTENT_KEYS = [
  "text",
  "Text",
  "fulltext",
  "fullText",
  "FullText",
  "article_content",
  "articleContent",
  "ArticleContent",
  "law_content",
  "lawContent",
  "LawContent",
  "law_item_content",
  "lawItemContent",
  "LawItemContent",
  "content",
  "Content",
  "judgment_result",
  "judgmentResult",
  "JudgmentResult",
  "正文",
  "法条内容",
  "裁判结果",
] as const

const URL_KEYS = [
  "url",
  "Url",
  "URL",
  "link",
  "Link",
  "source_url",
  "sourceUrl",
  "SourceUrl",
  "original_url",
  "originalUrl",
  "OriginalUrl",
  "pkulaw_url",
  "pkulawUrl",
  "PkulawUrl",
  "PkulawLink",
  "full_text_url",
  "fullTextUrl",
  "FullTextUrl",
  "FullTextURL",
  "law_url",
  "lawUrl",
  "LawUrl",
  "LawURL",
  "case_url",
  "caseUrl",
  "CaseUrl",
  "CaseURL",
  "doc_url",
  "docUrl",
  "DocUrl",
  "DocURL",
  "web_url",
  "webUrl",
  "WebUrl",
  "WebURL",
  "source_link",
  "sourceLink",
  "SourceLink",
  "detail_link",
  "detailLink",
  "DetailLink",
  "原文链接",
  "全文链接",
  "来源链接",
  "法宝链接",
  "链接地址",
] as const

const METADATA_FIELDS: Array<{ label: string; keys: readonly string[] }> = [
  { label: "法院", keys: ["court", "Court", "court_name", "courtName", "CourtName", "courthouse_name", "法院"] },
  { label: "裁判日期", keys: ["decision_date", "decisionDate", "DecisionDate", "judgment_date", "last_instance_date", "lastInstanceDate", "LastInstanceDate", "裁判日期", "审结日期"] },
  { label: "ControversialFocus", keys: ["ControversialFocus", "controversialFocus", "controversial_focus"] },
  { label: "Identified", keys: ["Identified", "identified"] },
  { label: "Ascertain", keys: ["Ascertain", "ascertain"] },
  { label: "CriminalPunish", keys: ["CriminalPunish", "criminalPunish", "criminal_punish"] },
  { label: "DefenseViewpoin", keys: ["DefenseViewpoin", "DefenseViewpoint", "defenseViewpoin", "defenseViewpoint", "defense_viewpoint"] },
  { label: "article", keys: ["article", "Article"] },
  { label: "referee_result", keys: ["referee_result", "Referee_Result", "refereeResult", "RefereeResult"] },
  { label: "法规分类", keys: ["category", "Category", "law_category", "lawCategory", "LawCategory", "法规分类"] },
  { label: "发布机关", keys: ["issue_department", "issueDepartment", "IssueDepartment", "department", "Department", "发布机关"] },
  { label: "发布日期", keys: ["issue_date", "issueDate", "IssueDate", "publish_date", "publishDate", "发布日期", "公布日期"] },
  { label: "施行日期", keys: ["implement_date", "implementDate", "ImplementDate", "实施日期", "施行日期"] },
  { label: "时效性", keys: ["timeliness", "Timeliness", "TimelinessDic", "时效性"] },
  { label: "效力位阶", keys: ["effectiveness", "Effectiveness", "EffectivenessDic", "效力位阶"] },
  { label: "参照级别", keys: ["case_grade", "caseGrade", "CaseGrade", "参照级别"] },
  { label: "文书类型", keys: ["doc_type", "docType", "DocType", "document_attr", "documentAttr", "DocumentAttr", "文书类型"] },
  { label: "案件类型", keys: ["case_type", "caseType", "CaseType", "case_class_name", "caseClassName", "CaseClassName", "案件类型"] },
  { label: "文号", keys: ["document_number", "documentNumber", "DocumentNumber", "DocumentNO", "DocumentNo", "发文字号", "文号"] },
]

const KNOWN_DISPLAY_KEYS = new Set<string>([
  ...TITLE_KEYS,
  ...SUBTITLE_KEYS,
  ...EXCERPT_KEYS,
  ...CONTENT_KEYS,
  ...URL_KEYS,
  ...TOTAL_KEYS,
  ...METADATA_FIELDS.flatMap((field) => field.keys),
  "id",
  "Id",
  "gid",
  "Gid",
  "code",
  "Code",
  "status",
  "Status",
  "message",
  "Message",
  "msg",
  "Msg",
  "description",
  "Description",
  "start",
  "Start",
  "end",
  "End",
])

const RECOGNITION_SPAN_TEXT_KEYS = [
  "text",
  "Text",
  "case_number",
  "caseNumber",
  "CaseNumber",
  "case_no",
  "caseNo",
  "CaseNo",
  "anhao",
  "Anhao",
  "案号",
] as const

const PROTOCOL_SUCCESS_VALUES = new Set([
  "ok",
  "success",
  "succeeded",
  "成功",
  "查询成功",
  "调用成功",
])

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function parseEmbeddedJson(value: unknown, depth = 0): unknown {
  if (typeof value !== "string" || depth > 3) return value
  let source = value.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(source)
  if (fenced?.[1]) source = fenced[1].trim()
  if (!source.startsWith("{") && !source.startsWith("[") && !source.startsWith("\"")) {
    return value
  }
  try {
    const parsed = JSON.parse(source) as unknown
    return typeof parsed === "string" ? parseEmbeddedJson(parsed, depth + 1) : parsed
  } catch {
    return value
  }
}

function asDisplayString(value: unknown): string | undefined {
  const parsed = parseEmbeddedJson(value)
  if (typeof parsed === "string") return parsed.trim() || undefined
  if (typeof parsed === "number" || typeof parsed === "boolean") return String(parsed)
  if (Array.isArray(parsed) && parsed.every((item) => ["string", "number", "boolean"].includes(typeof item))) {
    const display = parsed.map(String).filter(Boolean).join("、")
    return display || undefined
  }
  return undefined
}

function firstString(record: Record<string, unknown>, keys: readonly string[]) {
  for (const key of keys) {
    const value = asDisplayString(record[key])
    if (value) return value
  }
  return undefined
}

function looksLikeResultRecord(value: unknown) {
  const record = asRecord(parseEmbeddedJson(value))
  if (!record) return false
  return [...TITLE_KEYS, ...SUBTITLE_KEYS, ...CONTENT_KEYS, ...URL_KEYS]
    .some((key) => record[key] !== undefined)
}

function isProtocolSuccessValue(value: unknown) {
  const display = asDisplayString(value)?.trim().toLocaleLowerCase("zh-CN")
  return Boolean(display && PROTOCOL_SUCCESS_VALUES.has(display))
}

function isStructurallyEmptyPayload(value: unknown, depth = 0): boolean {
  if (depth > 8) return false
  const parsed = parseEmbeddedJson(value)
  if (parsed === null || parsed === undefined) return true
  if (typeof parsed === "string") {
    return !parsed.trim() || isProtocolSuccessValue(parsed)
  }
  if (typeof parsed === "number" || typeof parsed === "boolean") return false
  if (Array.isArray(parsed)) {
    return parsed.length === 0 || parsed.every((item) => isStructurallyEmptyPayload(item, depth + 1))
  }
  const record = asRecord(parsed)
  if (!record) return false
  const entries = Object.entries(record)
  if (entries.length === 0) return true
  return entries.every(([key, item]) => {
    if (/^(?:status|message|code)$/i.test(key) && isProtocolSuccessValue(item)) return true
    return isStructurallyEmptyPayload(item, depth + 1)
  })
}

function isRecognitionPosition(value: unknown) {
  const numeric = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10)
  return Number.isInteger(numeric) && numeric >= 0
}

function isTraceableCaseRecord(record: Record<string, unknown>) {
  return Boolean(
    firstString(record, TITLE_KEYS)
    || firstUrl(record)
    || firstString(record, [
      "court",
      "Court",
      "court_name",
      "courtName",
      "CourtName",
      "courthouse_name",
      "decision_date",
      "decisionDate",
      "DecisionDate",
      "judgment_date",
      "gid",
      "Gid",
    ]),
  )
}

function isAnhaoRecognitionSpan(value: unknown) {
  const rawRecord = asRecord(parseEmbeddedJson(value))
  if (!rawRecord) return false
  const record = flattenItemRecord(rawRecord)
  const text = firstString(record, RECOGNITION_SPAN_TEXT_KEYS)
  return Boolean(
    text
    && isRecognitionPosition(record.start ?? record.Start)
    && isRecognitionPosition(record.end ?? record.End)
    && !isTraceableCaseRecord(record),
  )
}

function emptyResultSummary(toolName: PkulawMcpToolName, recognizedOnly: boolean) {
  if (toolName === "anhao_recognition") {
    return recognizedOnly
      ? "已识别到案号，但未匹配到可溯源的北大法宝案例。"
      : "北大法宝未返回该案号对应的案例信息。"
  }
  if (toolName === "law_recognition") {
    return "北大法宝未返回可溯源的法规或法条信息。"
  }
  return "未返回匹配结果。"
}

function findItems(value: unknown, depth = 0): unknown[] {
  if (depth > 7) return []
  const parsed = parseEmbeddedJson(value)
  if (Array.isArray(parsed)) return parsed
  const record = asRecord(parsed)
  if (!record) return []

  for (const key of ARRAY_KEYS) {
    if (!(key in record)) continue
    const candidate = parseEmbeddedJson(record[key])
    if (Array.isArray(candidate)) return candidate
    const nested = findItems(candidate, depth + 1)
    if (nested.length > 0) return nested
  }

  const numericEntries = Object.entries(record)
    .filter(([key, item]) => /^\d+$/.test(key) && looksLikeResultRecord(item))
    .sort(([left], [right]) => Number(left) - Number(right))
    .map(([, item]) => item)
  if (numericEntries.length > 0) return numericEntries

  for (const nestedValue of Object.values(record)) {
    const parsedNested = parseEmbeddedJson(nestedValue)
    if (Array.isArray(parsedNested) && parsedNested.some(looksLikeResultRecord)) {
      return parsedNested
    }
    const nested = findItems(parsedNested, depth + 1)
    if (nested.length > 0) return nested
  }
  return []
}

function findTotal(value: unknown, depth = 0): number | undefined {
  if (depth > 7) return undefined
  const parsed = parseEmbeddedJson(value)
  const record = asRecord(parsed)
  if (!record) return undefined
  for (const key of TOTAL_KEYS) {
    const raw = record[key]
    const numeric = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10)
    if (Number.isFinite(numeric) && numeric >= 0) return numeric
  }
  for (const key of ARRAY_KEYS) {
    if (!(key in record)) continue
    const nested = findTotal(record[key], depth + 1)
    if (nested !== undefined) return nested
  }
  for (const nestedValue of Object.values(record)) {
    const nested = findTotal(nestedValue, depth + 1)
    if (nested !== undefined) return nested
  }
  return undefined
}

function safeUrl(value: string | undefined) {
  if (!value) return undefined
  const source = value.trim().replaceAll("&amp;", "&")
  const embeddedUrl = source.match(/https?:\/\/[^\s<>"']+/i)?.[0]
  const candidate = (embeddedUrl ?? source)
    .replace(/[\])}>\uff0c\u3002\uff1b;]+$/, "")
  const absoluteCandidate = candidate.startsWith("//")
    ? `https:${candidate}`
    : candidate.startsWith("/")
      ? `https://www.pkulaw.com${candidate}`
      : /^www\./i.test(candidate)
        ? `https://${candidate}`
        : candidate
  try {
    const url = new URL(absoluteCandidate)
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined
  } catch {
    return undefined
  }
}

function firstUrl(record: Record<string, unknown>) {
  for (const key of URL_KEYS) {
    const url = safeUrl(asDisplayString(record[key]))
    if (url) return url
  }
  for (const [key, value] of Object.entries(record)) {
    if (!/(?:url|link|href|\u94fe\u63a5|\u5730\u5740)/i.test(key)) continue
    const url = safeUrl(asDisplayString(value))
    if (url) return url
  }
  for (const value of Object.values(record)) {
    const url = safeUrl(asDisplayString(value))
    if (url) return url
  }
  return undefined
}

function flattenItemRecord(value: Record<string, unknown>) {
  for (const key of ["item", "Item", "record", "Record", "data", "Data", "result", "Result"]) {
    const nested = asRecord(parseEmbeddedJson(value[key]))
    if (nested && looksLikeResultRecord(nested)) return { ...value, ...nested }
  }
  return value
}

function fallbackMetadata(record: Record<string, unknown>) {
  return Object.entries(record)
    .filter(([key, value]) => {
      const display = asDisplayString(value)
      return !KNOWN_DISPLAY_KEYS.has(key) && display && !safeUrl(display)
    })
    .slice(0, 8)
    .map(([label, value]) => ({ label, value: asDisplayString(value)! }))
}

function articleNumberFromContent(content: string | undefined) {
  if (!content) return undefined
  return /^\s*(第[〇零一二两三四五六七八九十百千万亿\d]+条(?:之[〇零一二两三四五六七八九十百千万亿\d]+)?)/
    .exec(content)?.[1]
}

function normalizeItem(value: unknown, index: number, toolName: PkulawMcpToolName): PkulawResultItem {
  const parsed = parseEmbeddedJson(value)
  if (typeof parsed === "string") {
    return {
      id: `${toolName}-${index}`,
      title: toolName === "get_law_item_content" ? "法条原文" : `结果 ${index + 1}`,
      content: parsed,
    }
  }
  const rawRecord = asRecord(parsed)
  if (!rawRecord) {
    return { id: `${toolName}-${index}`, title: `结果 ${index + 1}`, content: asDisplayString(parsed), raw: parsed }
  }
  const record = flattenItemRecord(rawRecord)

  const badges = [
    firstString(record, ["timeliness", "Timeliness", "TimelinessDic", "时效性"]),
    firstString(record, ["case_grade", "caseGrade", "CaseGrade", "参照级别"]),
    firstString(record, ["doc_type", "docType", "DocType", "document_attr", "documentAttr", "DocumentAttr", "文书类型"]),
  ].filter((item): item is string => Boolean(item))

  const metadata = METADATA_FIELDS.flatMap(({ label, keys }) => {
    const item = firstString(record, keys)
    return item ? [{ label, value: item }] : []
  })
  const extraMetadata = fallbackMetadata(record)
  let content = firstString(record, CONTENT_KEYS)
  if (
    toolName === "anhao_recognition"
    && isRecognitionPosition(record.start ?? record.Start)
    && isRecognitionPosition(record.end ?? record.End)
    && content === firstString(record, RECOGNITION_SPAN_TEXT_KEYS)
  ) {
    content = undefined
  }
  const subtitle = firstString(record, SUBTITLE_KEYS)
    ?? (toolName === "get_law_item_content" ? articleNumberFromContent(content) : undefined)

  return {
    id: firstString(record, ["id", "Id", "gid", "Gid", "unique_id", "uniqueId", "case_id", "caseId", "law_id", "lawId"])
      ?? `${toolName}-${index}`,
    title: firstString(record, TITLE_KEYS) ?? `结果 ${index + 1}`,
    subtitle,
    badges: badges.length > 0 ? [...new Set(badges)] : undefined,
    metadata: metadata.length > 0 || extraMetadata.length > 0
      ? [...metadata, ...extraMetadata].slice(0, 10)
      : undefined,
    excerpt: firstString(record, EXCERPT_KEYS),
    content,
    sourceUrl: firstUrl(record),
    raw: record,
  }
}

function formatFallback(value: unknown) {
  try {
    const formatted = typeof value === "string" ? value : JSON.stringify(value, null, 2)
    if (!formatted) return undefined
    return formatted.length > 24_000 ? `${formatted.slice(0, 24_000)}\n…` : formatted
  } catch {
    return undefined
  }
}

export function normalizePkulawResult(
  toolName: PkulawMcpToolName,
  result: Pick<PkulawMcpCallResult, "data" | "text">,
): PkulawNormalizedResult {
  const payload = parseEmbeddedJson(result.data ?? result.text)
  const discovered = findItems(payload)
  const record = asRecord(payload)
  const recordIsRecognitionSpan = toolName === "anhao_recognition"
    && Boolean(record && isAnhaoRecognitionSpan(record))
  const recognizedOnlyItems = toolName === "anhao_recognition"
    ? discovered.filter(isAnhaoRecognitionSpan)
    : []
  const itemCandidates = toolName === "anhao_recognition"
    ? discovered.filter((item) => !isAnhaoRecognitionSpan(item))
    : discovered
  const singleObjectTools: PkulawMcpToolName[] = [
    "get_law_item_content",
    "get_linked_content",
  ]
  const items = record && toolName === "get_law_item_content"
    ? [normalizeItem(record, 0, toolName)]
    : itemCandidates.length > 0
      ? itemCandidates.map((item, index) => normalizeItem(item, index, toolName))
      : record && !recordIsRecognitionSpan
        && (singleObjectTools.includes(toolName) || looksLikeResultRecord(record))
      ? [normalizeItem(record, 0, toolName)]
      : []
  const reportedTotal = findTotal(payload)
  const upstreamSummary = record
    ? firstString(record, ["summary", "Summary", "message", "Message", "msg", "Msg", "description", "Description"])
    : undefined
  const meaningfulSummary = upstreamSummary && !isProtocolSuccessValue(upstreamSummary)
    ? upstreamSummary
    : undefined
  const recognizedOnly = recordIsRecognitionSpan || recognizedOnlyItems.length > 0
  return {
    items,
    total: Math.max(reportedTotal ?? 0, items.length),
    summary: meaningfulSummary
      ?? (items.length === 0 ? emptyResultSummary(toolName, recognizedOnly) : undefined),
    rawFallback: items.length === 0
      && !meaningfulSummary
      && !recognizedOnly
      && !isStructurallyEmptyPayload(payload)
      ? formatFallback(payload)
      : undefined,
  }
}

function escapeMarkdownInline(value: string) {
  return value.replace(/([\\`*_[\]<>])/g, "\\$1")
}

function resultItemMarkdown(item: PkulawResultItem, index: number) {
  const title = escapeMarkdownInline(item.title)
  const heading = item.sourceUrl
    ? `## ${index + 1}. [${title}](${item.sourceUrl})`
    : `## ${index + 1}. ${title}`
  return [
    heading,
    "",
    item.subtitle ? `- 案号 / 条号：${item.subtitle}` : undefined,
    item.badges?.length ? `- 标签：${item.badges.join("、")}` : undefined,
    ...(item.metadata?.map(({ label, value }) => `- ${label}：${value}`) ?? []),
    item.excerpt ? `\n${item.excerpt}` : undefined,
    item.content ? `\n${item.content}` : undefined,
    "",
  ].filter((line): line is string => line !== undefined).join("\n")
}

export function formatPkulawResultMarkdown(options: {
  result: PkulawNormalizedResult
  title?: string | null
  queryLabel?: string | null
  generatedAt?: Date
}) {
  const { result, title = "北大法宝检索结果", queryLabel, generatedAt = new Date() } = options
  const loadedCount = result.items.length
  const reportedCount = result.total ?? loadedCount
  const countLabel = reportedCount === loadedCount
    ? `${loadedCount} 条`
    : `${reportedCount} 条（已加载 ${loadedCount} 条）`
  const body = loadedCount > 0
    ? result.items.map(resultItemMarkdown).join("\n")
    : result.rawFallback?.trim() || result.summary?.trim() || "未返回匹配结果。"

  return [
    `# ${escapeMarkdownInline(title || "北大法宝检索结果")}`,
    "",
    queryLabel ? `- 检索条件：${queryLabel}` : undefined,
    `- 结果数量：${countLabel}`,
    `- 保存时间：${generatedAt.toLocaleString("zh-CN")}`,
    "",
    body,
  ].filter((line): line is string => line !== undefined).join("\n")
}

const PKULAW_MARKDOWN_KEYS = [
  "linked_content",
  "linkedContent",
  "markdown",
  "text",
  "content",
  "output",
  "answer",
  "value",
  "data",
  "result",
  "response",
  "payload",
  "structuredContent",
  "structured_content",
  "message",
] as const

function findPkulawMarkdown(value: unknown, depth = 0): string | undefined {
  if (depth > 8) return undefined
  const parsed = parseEmbeddedJson(value)
  if (typeof parsed === "string") return parsed.trim() || undefined
  if (Array.isArray(parsed)) {
    const parts = parsed
      .map((item) => findPkulawMarkdown(item, depth + 1))
      .filter((item): item is string => Boolean(item))
    return parts.length > 0 ? parts.join("\n") : undefined
  }
  const record = asRecord(parsed)
  if (!record) return undefined

  const blockType = asDisplayString(record.type)?.toLowerCase()
  if (blockType === "text") {
    const textBlock = findPkulawMarkdown(record.text, depth + 1)
    if (textBlock) return textBlock
  }
  if (blockType) return undefined

  for (const key of PKULAW_MARKDOWN_KEYS) {
    if (!(key in record)) continue
    const candidate = findPkulawMarkdown(record[key], depth + 1)
    if (candidate) return candidate
  }
  return undefined
}

export function extractPkulawMarkdown(result: Pick<PkulawMcpCallResult, "data" | "text">): string {
  const text = findPkulawMarkdown(result.text)
  if (text) return text
  const data = findPkulawMarkdown(result.data)
  if (data) return data
  throw new Error("北大法宝未返回可用的 Markdown 内容")
}
