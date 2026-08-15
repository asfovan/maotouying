/**
 * 把 OCR 产出的 HTML 表格转成 Markdown 管道表格。
 *
 * GLM-OCR 对票据、送达回证、工程量清单这类版面会输出 `<table border="1">`，
 * 而应用的两个 Markdown 渲染器都未启用 raw HTML，这些表格既渲染不出来、
 * 又会以超长单行撑破布局。新提取正文在落盘前转换；渲染入口还会复用本函数
 * 处理存量缓存和整理稿，但不会因为打开文档而回写用户磁盘。
 *
 * 关键取舍：Markdown 表格语法**没有**合并单元格。`colspan`/`rowspan` 只能
 * 展开成多个格子（内容放第一格、其余留空）——内容一个字不丢，但视觉上的
 * 合并效果无法保留。对"能读、能搜、能核对金额"够用，对"还原原始排版"不够。
 *
 * 不用 LLM：卷宗里的金额与编号不允许被改写，且转换必须可测试、可重放。
 */

const TABLE_TAG_PATTERN = /<\/?table(?:\s[^>]*)?>/gi
const ROW_PATTERN = /<tr[\s>][\s\S]*?<\/tr>/gi
const CELL_PATTERN = /<(t[dh])([^>]*)>([\s\S]*?)<\/\1>/gi

interface TableRange {
  start: number
  end: number
}

/** 一个已展开到网格上的单元格；null 表示被上方 rowspan 占位。 */
type GridCell = string | null

interface ParsedCell {
  text: string
  colspan: number
  rowspan: number
}

interface ParsedRow {
  cells: ParsedCell[]
  hasHeaderCell: boolean
  inThead: boolean
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    // & 必须最后解，否则会二次解码 "&amp;lt;" 这类内容
    .replace(/&amp;/gi, "&")
}

/**
 * 单元格文本规范化：Markdown 表格的一个格子必须落在一行内，且 `|` 会被
 * 当作列分隔符。渲染器不支持 raw HTML，所以换行只能退化成空格——用 `<br>`
 * 会原样显示成字面文本。
 */
function normalizeCellText(raw: string): string {
  return decodeEntities(
    raw
      .replace(/<br\s*\/?>/gi, "\n")
      // 只剥合法标签名（字母或 /字母 开头）。发票密码区里有 "<3344>"、
      // "<*6-06702" 这类片段，用 /<[^>]+>/ 会把票据校验数据整段吃掉。
      .replace(/<\/?[a-zA-Z][^>]*>/g, ""),
  )
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\|/g, "\\|")
    .trim()
}

function parseSpan(attributes: string, name: "colspan" | "rowspan"): number {
  const match = attributes.match(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, "i"))
  if (!match) return 1
  const value = Number.parseInt(match[1] ?? "", 10)
  // 上游偶尔给出 0 或超大值；夹逼到合理范围，避免撑爆网格。
  return Number.isFinite(value) && value > 0 ? Math.min(value, 100) : 1
}

function parseRow(rowHtml: string): ParsedCell[] {
  const cells: ParsedCell[] = []
  for (const match of rowHtml.matchAll(CELL_PATTERN)) {
    cells.push({
      text: normalizeCellText(match[3] ?? ""),
      colspan: parseSpan(match[2] ?? "", "colspan"),
      rowspan: parseSpan(match[2] ?? "", "rowspan"),
    })
  }
  return cells
}

function parseRows(tableHtml: string): ParsedRow[] {
  const theadRanges = [...tableHtml.matchAll(/<thead[\s>][\s\S]*?<\/thead>/gi)].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }))

  return [...tableHtml.matchAll(ROW_PATTERN)].map((match) => {
    const rowHtml = match[0]
    const rowIndex = match.index ?? 0
    return {
      cells: parseRow(rowHtml),
      hasHeaderCell: /<th[\s>]/i.test(rowHtml),
      inThead: theadRanges.some((range) => rowIndex >= range.start && rowIndex < range.end),
    }
  })
}

/**
 * 未闭合表格的收尾边界：最后一个 `</tr>`。
 *
 * OCR 输出不保证格式良好——现场真实出现过同一区间 2 个 `<table>` 只有
 * 1 个 `</table>`。这类片段的**行级结构通常仍然完整**（27 个 `<tr>`、76 个
 * 单元格），而 `parseRow` 本就基于 `<tr>…</tr>` 解析、不依赖 `</table>`，
 * 所以能尽力还原；以最后一个 `</tr>` 收尾可避免吞掉表格之后的正文。
 */
function findLastRowEnd(text: string, from: number): number {
  let end = -1
  for (const match of text.slice(from).matchAll(/<\/tr\s*>/gi)) {
    end = from + (match.index ?? 0) + match[0].length
  }
  return end
}

function findOutermostTableRanges(text: string): TableRange[] {
  const ranges: TableRange[] = []
  let depth = 0
  let outerStart = -1

  for (const match of text.matchAll(TABLE_TAG_PATTERN)) {
    const tag = match[0]
    const index = match.index ?? 0
    if (!/^<\//.test(tag)) {
      if (depth === 0) outerStart = index
      depth += 1
      continue
    }
    if (depth === 0) continue
    depth -= 1
    if (depth === 0 && outerStart >= 0) {
      ranges.push({ start: outerStart, end: index + tag.length })
      outerStart = -1
    }
  }

  // 标签不配对时不要整段放弃：那会让这一段成为全文唯一带 HTML 标签的内容，
  // 既渲染不出表格，又会拖垮该段的整理完整性检查。
  if (depth > 0 && outerStart >= 0) {
    const end = findLastRowEnd(text, outerStart)
    if (end > outerStart) ranges.push({ start: outerStart, end })
  }

  return ranges
}

function findImmediateNestedTableRanges(tableHtml: string): TableRange[] {
  const ranges: TableRange[] = []
  const starts: number[] = []

  for (const match of tableHtml.matchAll(TABLE_TAG_PATTERN)) {
    const tag = match[0]
    const index = match.index ?? 0
    if (!/^<\//.test(tag)) {
      starts.push(index)
      continue
    }
    const start = starts.pop()
    if (start === undefined) continue
    // 闭合后栈中只剩最外层，说明刚闭合的是它的直接内层表格。
    if (starts.length === 1) ranges.push({ start, end: index + tag.length })
  }

  return ranges
}

function replaceImmediateNestedTables(
  tableHtml: string,
  replacement: (nestedTable: string) => string,
): string {
  let output = tableHtml
  const ranges = findImmediateNestedTableRanges(tableHtml)
  for (const range of ranges.reverse()) {
    const nested = tableHtml.slice(range.start, range.end)
    output = `${output.slice(0, range.start)} ${replacement(nested)} ${output.slice(range.end)}`
  }
  return output
}

function flattenTableForCell(tableHtml: string): string {
  const flattenedNested = replaceImmediateNestedTables(tableHtml, flattenTableForCell)
  const rows = parseRows(flattenedNested).filter((row) => row.cells.length > 0)
  if (rows.length === 0) return normalizeCellText(flattenedNested)
  return rows
    .map((row) => row.cells.map((cell) => cell.text).filter(Boolean).join(" / "))
    .filter(Boolean)
    .join("；")
}

/**
 * 按 HTML 表格布局规则把带 span 的单元格铺到二维网格上。
 * rowspan 会在后续行的对应列留下占位，保证列对齐不错位。
 */
function buildGrid(rows: ParsedCell[][]): string[][] {
  const grid: GridCell[][] = []

  const ensureRow = (index: number) => {
    while (grid.length <= index) grid.push([])
    return grid[index]!
  }

  rows.forEach((cells, rowIndex) => {
    const row = ensureRow(rowIndex)
    let column = 0
    for (const cell of cells) {
      // 跳过被上方 rowspan 占据的列
      while (row[column] !== undefined) column += 1
      for (let offset = 0; offset < cell.colspan; offset += 1) {
        // 合并单元格展开：内容只放第一格，其余留空。
        row[column + offset] = offset === 0 ? cell.text : ""
      }
      for (let extra = 1; extra < cell.rowspan; extra += 1) {
        const spanned = ensureRow(rowIndex + extra)
        for (let offset = 0; offset < cell.colspan; offset += 1) {
          spanned[column + offset] = ""
        }
      }
      column += cell.colspan
    }
  })

  const width = grid.reduce((max, row) => Math.max(max, row.length), 0)
  // 补齐到统一列数：Markdown 表格要求每行列数一致，否则渲染错乱。
  return grid.map((row) => {
    const filled: string[] = []
    for (let index = 0; index < width; index += 1) filled.push(row[index] ?? "")
    return filled
  })
}

function selectHeaderRowIndex(rows: ParsedRow[]): number {
  const hasContent = (row: ParsedRow) => row.cells.some((cell) => cell.text.length > 0)
  const findIndex = (predicate: (row: ParsedRow) => boolean) => rows.findIndex(
    (row) => hasContent(row) && predicate(row),
  )

  const theadIndex = findIndex((row) => row.inThead)
  if (theadIndex >= 0) return theadIndex

  const headerCellIndex = findIndex((row) => row.hasHeaderCell)
  if (headerCellIndex >= 0) return headerCellIndex

  const firstContentIndex = rows.findIndex(hasContent)
  return firstContentIndex >= 0 ? firstContentIndex : 0
}

function renderMarkdownTable(grid: string[][], headerRowIndex = 0): string | null {
  if (grid.length === 0 || grid[0]!.length === 0) return null
  const toLine = (cells: string[]) => `| ${cells.join(" | ")} |`
  const separator = `| ${grid[0]!.map(() => "---").join(" | ")} |`
  const header = grid[headerRowIndex]
  if (!header) return null
  const body = grid.filter((_, index) => index !== headerRowIndex)
  return [toLine(header), separator, ...body.map(toLine)].join("\n")
}

/** 导出供测试：单个 `<table>` 片段 → Markdown；无法转换时返回 null。 */
export function convertHtmlTableToMarkdown(tableHtml: string): string | null {
  const outerRanges = findOutermostTableRanges(tableHtml)
  if (outerRanges.length !== 1) return null
  const flattenedNested = replaceImmediateNestedTables(tableHtml, flattenTableForCell)

  const rows = parseRows(flattenedNested).filter((row) => row.cells.length > 0)
  if (rows.length === 0) return null
  return renderMarkdownTable(
    buildGrid(rows.map((row) => row.cells)),
    selectHeaderRowIndex(rows),
  )
}

/**
 * 把正文里所有 HTML 表格替换成 Markdown 表格，其余内容原样保留。
 * 任一表格转换失败时保留该表格原文——**宁可显示原始 HTML，也不丢内容**。
 */
export function convertHtmlTablesToMarkdown(text: string): string {
  // 绝大多数文档不含 HTML 表格，先快速跳过，避免整篇走正则。
  if (!/<table[\s>]/i.test(text)) return text
  const ranges = findOutermostTableRanges(text)
  if (ranges.length === 0) return text

  let cursor = 0
  let output = ""
  for (const range of ranges) {
    output += text.slice(cursor, range.start)
    const tableHtml = text.slice(range.start, range.end)
    const converted = convertHtmlTableToMarkdown(tableHtml)
    output += converted ? `\n\n${converted}\n\n` : tableHtml
    cursor = range.end
  }
  return output + text.slice(cursor)
}
