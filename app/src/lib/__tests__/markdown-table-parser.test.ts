import { describe, expect, it } from "vitest"
import {
  isMarkdownTableDivider,
  parseMarkdownTableRow,
  parseMarkdownTables,
} from "@/lib/markdown-table-parser"

describe("markdown-table-parser", () => {
  it("parses standard markdown tables", () => {
    const tables = parseMarkdownTables(`
| a | b |
| --- | --- |
| 1 | 2 |
`)

    expect(tables).toHaveLength(1)
    expect(tables[0]?.headers).toEqual(["a", "b"])
    expect(tables[0]?.rows).toEqual([["1", "2"]])
  })

  it("skips malformed blocks without divider lines", () => {
    const tables = parseMarkdownTables(`
| a | b |
| 1 | 2 |
`)

    expect(tables).toHaveLength(0)
  })

  it("parses tables with extra surrounding spaces", () => {
    const tables = parseMarkdownTables(`
  | 日期 | 事件 |
  | --- | --- |
  | 2024-03-01 | 签约 |
`)

    expect(tables[0]?.headers).toEqual(["日期", "事件"])
    expect(tables[0]?.rows[0]).toEqual(["2024-03-01", "签约"])
  })

  it("parses individual rows without splitting escaped pipes", () => {
    expect(parseMarkdownTableRow("| 条款 \\| 说明 | 100 元 |"))
      .toEqual(["条款 | 说明", "100 元"])
    expect(isMarkdownTableDivider("| :--- | ---: |"))
      .toBe(true)
  })
})
