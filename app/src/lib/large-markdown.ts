import { convertHtmlTablesToMarkdown } from "@/lib/html-table-to-markdown"

// 2026-08-15 在 Windows Chrome 真实挂载 Milkdown：约 9,002 个表格型节点
// 首次超过 1 秒（1,008 ms）。按实施约定取该节点数的 60%，向下取整为 5,400。
// 同一环境 38,004 节点：Milkdown 11,594 ms，分块预览 260 ms。
export const LARGE_MARKDOWN_NODE_THRESHOLD = 5_400
export const LARGE_MARKDOWN_CHUNK_NODE_BUDGET = 1_500

export interface MarkdownComplexity {
  estimatedNodes: number
  tableCellNodes: number
  tableRows: number
  tableCount: number
  nonTableNonEmptyLines: number
  /**
   * 面向用户的正文字数（不含表格线、标题号等排版符号）。
   *
   * `estimatedNodes` 是渲染成本的度量，只对开发者有意义；界面上要让律师
   * 一眼判断"这份文档有多大"，只能用字数。
   */
  approximateCharacters: number
}

/**
 * 把字数说成律师能直接判断的量。
 *
 * 界面上不出现"渲染节点""分块""降级"这类实现词汇：它们描述的是我们的
 * 渲染开销，而用户要判断的是"这份卷宗有多大、我现在能做什么"。
 */
export function formatDocumentScale(characters: number): string {
  if (characters >= 10_000) return `约 ${(characters / 10_000).toFixed(1)} 万字`
  if (characters >= 1_000) return `约 ${Math.round(characters / 1_000)} 千字`
  return `约 ${characters} 字`
}

export interface MarkdownPreviewChunk {
  index: number
  content: string
  estimatedNodes: number
  estimatedHeightPx: number
  startLine: number
  endLine: number
  containsTable: boolean
}

interface AnalyzedLines {
  lines: string[]
  tableLineIndexes: Set<number>
  tableRanges: Array<{ start: number; end: number }>
}

interface ChunkUnit {
  start: number
  end: number
  estimatedNodes: number
  estimatedHeightPx: number
  containsTable: boolean
}

function countUnescapedPipes(line: string): number {
  let count = 0
  let escaped = false
  for (const character of line) {
    if (character === "\\" && !escaped) {
      escaped = true
      continue
    }
    if (character === "|" && !escaped) count += 1
    escaped = false
  }
  return count
}

function isPotentialTableLine(line: string): boolean {
  return countUnescapedPipes(line) >= 2
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  const cells = trimmed.split("|").map((cell) => cell.trim())
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
}

function analyzeLines(content: string): AnalyzedLines {
  const lines = content.split("\n")
  const tableLineIndexes = new Set<number>()
  const tableRanges: Array<{ start: number; end: number }> = []

  let index = 0
  while (index < lines.length) {
    if (!isPotentialTableLine(lines[index] ?? "")) {
      index += 1
      continue
    }
    const start = index
    while (index < lines.length && isPotentialTableLine(lines[index] ?? "")) index += 1
    const end = index - 1
    const isTable = end > start
      && lines.slice(start, end + 1).some(isTableSeparatorLine)
    if (!isTable) continue
    tableRanges.push({ start, end })
    for (let lineIndex = start; lineIndex <= end; lineIndex += 1) {
      tableLineIndexes.add(lineIndex)
    }
  }

  return { lines, tableLineIndexes, tableRanges }
}

export function estimateMarkdownComplexity(content: string): MarkdownComplexity {
  const normalized = convertHtmlTablesToMarkdown(content)
  const analysis = analyzeLines(normalized)
  let tableCellNodes = 0
  let nonTableNonEmptyLines = 0
  let approximateCharacters = 0

  analysis.lines.forEach((line, index) => {
    // 表格线、标题号、强调符不是正文，计入会让字数虚高（该整理稿含 55.9 万
    // 字符，其中 12.1 万是排版符号）。
    approximateCharacters += line.replace(/[|\-\s#*`>]/g, "").length
    if (analysis.tableLineIndexes.has(index)) {
      tableCellNodes += Math.max(1, countUnescapedPipes(line) - 1)
    } else if (line.trim()) {
      nonTableNonEmptyLines += 1
    }
  })

  const tableRows = analysis.tableLineIndexes.size
  const tableCount = analysis.tableRanges.length
  return {
    estimatedNodes: tableCellNodes + tableRows + tableCount * 4 + nonTableNonEmptyLines,
    tableCellNodes,
    tableRows,
    tableCount,
    nonTableNonEmptyLines,
    approximateCharacters,
  }
}

export function shouldUseLargeMarkdownPreview(complexity: MarkdownComplexity): boolean {
  return complexity.estimatedNodes > LARGE_MARKDOWN_NODE_THRESHOLD
}

function estimateLineNodes(line: string, isTableLine: boolean): number {
  if (isTableLine) return Math.max(1, countUnescapedPipes(line) - 1) + 1
  return line.trim() ? 1 : 0
}

function buildChunkUnits(analysis: AnalyzedLines, nodeBudget: number): ChunkUnit[] {
  const tableRangeByStart = new Map(analysis.tableRanges.map((range) => [range.start, range]))
  const units: ChunkUnit[] = []
  let index = 0

  while (index < analysis.lines.length) {
    const tableRange = tableRangeByStart.get(index)
    if (tableRange) {
      let nodes = 4
      for (let lineIndex = tableRange.start; lineIndex <= tableRange.end; lineIndex += 1) {
        nodes += estimateLineNodes(analysis.lines[lineIndex] ?? "", true)
      }
      units.push({
        start: tableRange.start,
        end: tableRange.end,
        estimatedNodes: nodes,
        estimatedHeightPx: Math.max(120, (tableRange.end - tableRange.start + 1) * 36),
        containsTable: true,
      })
      index = tableRange.end + 1
      continue
    }

    const start = index
    let nodes = 0
    // 高度按"会渲染出元素的行"算，不按行数。Markdown 的空行只是段落分隔符，
    // 不占垂直空间；整理稿里空行能占到总行数的一半，按行数算会把占位高度
    // 整体抬高约 45%（实测 824,040 px → 449,488 px），撑出一个远超真实内容
    // 的滚动区域，拖慢每一次布局重排。
    let renderedLines = 0
    while (index < analysis.lines.length && !tableRangeByStart.has(index)) {
      const line = analysis.lines[index] ?? ""
      const lineNodes = estimateLineNodes(line, false)
      nodes += lineNodes
      if (lineNodes > 0) renderedLines += 1
      index += 1
      if (!line.trim()) break
      if (nodes >= nodeBudget) break
    }
    units.push({
      start,
      end: index - 1,
      estimatedNodes: nodes,
      // 不设下限：unit 在遇到空行时就切断，纯空行 unit 的 renderedLines 为 0，
      // 兜底成 28px 会让每个空行都重新占回一行高度。
      estimatedHeightPx: renderedLines * 28,
      containsTable: false,
    })
  }

  return units
}

export function splitMarkdownIntoPreviewChunks(
  content: string,
  nodeBudget = LARGE_MARKDOWN_CHUNK_NODE_BUDGET,
): MarkdownPreviewChunk[] {
  const normalized = convertHtmlTablesToMarkdown(content)
  const analysis = analyzeLines(normalized)
  const units = buildChunkUnits(analysis, nodeBudget)
  const chunks: MarkdownPreviewChunk[] = []
  let pending: ChunkUnit[] = []
  let pendingNodes = 0

  const flush = () => {
    if (pending.length === 0) return
    const startLine = pending[0]!.start
    const endLine = pending[pending.length - 1]!.end
    chunks.push({
      index: chunks.length,
      content: analysis.lines.slice(startLine, endLine + 1).join("\n"),
      estimatedNodes: pendingNodes,
      estimatedHeightPx: pending.reduce((total, unit) => total + unit.estimatedHeightPx, 0),
      startLine,
      endLine,
      containsTable: pending.some((unit) => unit.containsTable),
    })
    pending = []
    pendingNodes = 0
  }

  for (const unit of units) {
    if (pending.length > 0 && pendingNodes + unit.estimatedNodes > nodeBudget) flush()
    pending.push(unit)
    pendingNodes += unit.estimatedNodes
    if (pendingNodes >= nodeBudget) flush()
  }
  flush()
  return chunks
}

export function findMarkdownPreviewChunk(
  chunks: MarkdownPreviewChunk[],
  query: string,
  afterIndex = -1,
): number | null {
  const normalized = query.trim().toLocaleLowerCase("zh-CN")
  if (!normalized || chunks.length === 0) return null
  for (let offset = 1; offset <= chunks.length; offset += 1) {
    const index = (afterIndex + offset) % chunks.length
    if (chunks[index]?.content.toLocaleLowerCase("zh-CN").includes(normalized)) return index
  }
  return null
}
