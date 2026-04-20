export interface ParsedTable {
  headers: string[]
  rows: string[][]
  startLine: number
}

function parseTableLine(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim())
}

function isTableLine(line: string): boolean {
  return /^\s*\|.+\|\s*$/.test(line)
}

function isDividerLine(line: string): boolean {
  return /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(line)
}

export function parseMarkdownTables(markdown: string): ParsedTable[] {
  const lines = markdown.split(/\r?\n/)
  const tables: ParsedTable[] = []

  for (let index = 0; index < lines.length - 1; index += 1) {
    const headerLine = lines[index] ?? ""
    const dividerLine = lines[index + 1] ?? ""

    if (!isTableLine(headerLine) || !isDividerLine(dividerLine)) {
      continue
    }

    const rows: string[][] = []
    let rowIndex = index + 2

    while (rowIndex < lines.length) {
      const rowLine = lines[rowIndex] ?? ""
      if (!isTableLine(rowLine)) {
        break
      }

      rows.push(parseTableLine(rowLine))
      rowIndex += 1
    }

    tables.push({
      headers: parseTableLine(headerLine),
      rows,
      startLine: index,
    })

    index = rowIndex - 1
  }

  return tables
}
