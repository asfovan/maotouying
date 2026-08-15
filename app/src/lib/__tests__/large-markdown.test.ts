import { describe, expect, it } from "vitest"
import {
  LARGE_MARKDOWN_NODE_THRESHOLD,
  estimateMarkdownComplexity,
  findMarkdownPreviewChunk,
  shouldUseLargeMarkdownPreview,
  splitMarkdownIntoPreviewChunks,
} from "@/lib/large-markdown"

describe("large markdown preview", () => {
  it("estimates table cells, rows and structure separately from prose", () => {
    const complexity = estimateMarkdownComplexity([
      "正文一",
      "正文二",
      "",
      "| 字段 | 内容 |",
      "| --- | --- |",
      "| 法院 | 成都 |",
    ].join("\n"))

    expect(complexity).toEqual({
      estimatedNodes: 15,
      tableCellNodes: 6,
      tableRows: 3,
      tableCount: 1,
      nonTableNonEmptyLines: 2,
      // 正文一/正文二/字段/内容/法院/成都 共 14 字，表格线与分隔线不计入
      approximateCharacters: 14,
    })
  })

  it("keeps pure-text documents at roughly one node per non-empty line", () => {
    const content = Array.from({ length: 500 }, (_, index) => `第 ${index + 1} 段`).join("\n\n")
    const complexity = estimateMarkdownComplexity(content)

    expect(complexity.estimatedNodes).toBe(500)
    expect(complexity.tableCount).toBe(0)
  })

  it("routes only documents above the calibrated node threshold to read-only preview", () => {
    expect(shouldUseLargeMarkdownPreview({
      estimatedNodes: LARGE_MARKDOWN_NODE_THRESHOLD,
      tableCellNodes: 0,
      tableRows: 0,
      tableCount: 0,
      nonTableNonEmptyLines: LARGE_MARKDOWN_NODE_THRESHOLD,
      approximateCharacters: 0,
    })).toBe(false)
    expect(shouldUseLargeMarkdownPreview({
      estimatedNodes: LARGE_MARKDOWN_NODE_THRESHOLD + 1,
      tableCellNodes: 0,
      tableRows: 0,
      tableCount: 0,
      nonTableNonEmptyLines: LARGE_MARKDOWN_NODE_THRESHOLD + 1,
      approximateCharacters: 0,
    })).toBe(true)
  })

  it("never splits a markdown table even when its node count exceeds the chunk budget", () => {
    const table = [
      "| 编号 | 内容 |",
      "| --- | --- |",
      ...Array.from({ length: 20 }, (_, index) => `| ${index + 1} | 第 ${index + 1} 行 |`),
    ].join("\n")
    const content = `开头\n\n${table}\n\n结尾`
    const chunks = splitMarkdownIntoPreviewChunks(content, 8)
    const tableChunk = chunks.find((chunk) => chunk.content.includes("| 20 | 第 20 行 |"))

    expect(tableChunk?.content).toContain("| 编号 | 内容 |")
    expect(tableChunk?.content).toContain("| 1 | 第 1 行 |")
    expect(tableChunk?.content).toContain("| 20 | 第 20 行 |")
    expect(chunks.map((chunk) => chunk.content).join("\n")).toBe(content)
  })

  it("finds and jumps to content in an unloaded chunk with wrap-around", () => {
    const content = Array.from({ length: 30 }, (_, index) => `段落 ${index + 1}`).join("\n\n")
    const chunks = splitMarkdownIntoPreviewChunks(content, 5)
    const target = findMarkdownPreviewChunk(chunks, "段落 27", 0)

    expect(target).not.toBeNull()
    expect(target).toBeGreaterThan(1)
    expect(chunks[target!]?.content).toContain("段落 27")
    expect(findMarkdownPreviewChunk(chunks, "段落 1", target!)).toBe(0)
  })

  it("does not let blank lines inflate the placeholder height", () => {
    // 空行在 Markdown 里只是段落分隔符，不渲染成任何元素。整理稿有近一半是
    // 空行，按行数估高会把滚动区域整体撑高 40%，让每次布局重排都更贵。
    const paragraphs = Array.from({ length: 200 }, (_, index) => `第 ${index} 段正文内容。`)
    const totalHeight = (source: string) =>
      splitMarkdownIntoPreviewChunks(source).reduce((sum, chunk) => sum + chunk.estimatedHeightPx, 0)

    const compact = totalHeight(paragraphs.join("\n"))
    const padded = totalHeight(paragraphs.join("\n\n\n\n"))

    // 同样 200 段正文，无论中间垫多少空行，渲染出的元素完全一样
    expect(padded).toBe(compact)
  })
})
