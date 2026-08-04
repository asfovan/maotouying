export interface ParsedTable {
  headers: string[]
  rows: string[][]
  startLine: number
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  const cells: string[] = []
  let current = ""
  let consecutiveBackslashes = 0

  for (const character of trimmed) {
    if (character === "|" && consecutiveBackslashes % 2 === 0) {
      cells.push(current.trim().replace(/\\\|/g, "|"))
      current = ""
      consecutiveBackslashes = 0
      continue
    }

    current += character
    consecutiveBackslashes = character === "\\" ? consecutiveBackslashes + 1 : 0
  }

  cells.push(current.trim().replace(/\\\|/g, "|"))
  return cells
}

function isTableLine(line: string): boolean {
  return /^\s*\|.+\|\s*$/.test(line)
}

export function isMarkdownTableDivider(line: string): boolean {
  return /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(line)
}

export function parseMarkdownTableRow(line: string): string[] | null {
  return isTableLine(line) ? splitTableCells(line) : null
}

export function parseMarkdownTables(markdown: string): ParsedTable[] {
  const lines = markdown.split(/\r?\n/)
  const tables: ParsedTable[] = []

  for (let index = 0; index < lines.length - 1; index += 1) {
    const headerLine = lines[index] ?? ""
    const dividerLine = lines[index + 1] ?? ""

    if (!isTableLine(headerLine) || !isMarkdownTableDivider(dividerLine)) {
      continue
    }

    const rows: string[][] = []
    let rowIndex = index + 2

    while (rowIndex < lines.length) {
      const rowLine = lines[rowIndex] ?? ""
      if (!isTableLine(rowLine)) {
        break
      }

      rows.push(splitTableCells(rowLine))
      rowIndex += 1
    }

    tables.push({
      headers: splitTableCells(headerLine),
      rows,
      startLine: index,
    })

    index = rowIndex - 1
  }

  return tables
}
