import { describe, expect, it } from "vitest"
import {
  createLlmLengthLimitError,
  DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE,
  getDocumentDesensitizationChunkSize,
  isLlmLengthLimitError,
  mergeDocumentDesensitizationResults,
  splitTextForDesensitization,
} from "@/lib/document-desensitization-processing"

describe("document-desensitization-processing", () => {
  it("splits large text on readable boundaries without dropping content", () => {
    const source = Array.from({ length: 200 }, (_, index) => (
      `第${index + 1}段：张三联系电话13800000000，住所地：成都市高新区。\n\n`
    )).join("")

    const chunks = splitTextForDesensitization(source, 3000)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.join("")).toBe(source)
    expect(chunks.every((chunk) => chunk.length > 0)).toBe(true)
  })

  it("derives a conservative chunk size from context settings", () => {
    expect(getDocumentDesensitizationChunkSize(204800)).toBe(153600)
    expect(getDocumentDesensitizationChunkSize(32000)).toBe(24000)
    expect(getDocumentDesensitizationChunkSize(0)).toBe(12000)
  })

  it("derives smaller chunks for CJK-heavy text than English text", () => {
    const chinese = "这是一个中文法律文档段落。".repeat(3000)
    const english = "This is an English legal document paragraph. ".repeat(3000)

    expect(getDocumentDesensitizationChunkSize(16000, chinese)).toBeLessThan(
      getDocumentDesensitizationChunkSize(16000, english),
    )
  })

  it("hard-cuts very long text without readable separators", () => {
    const source = "张".repeat(30000)
    const chunks = splitTextForDesensitization(source, 6000)

    expect(chunks.join("")).toBe(source)
    expect(chunks.every((chunk) => chunk.length <= 6000)).toBe(true)
  })

  it("merges chunk results in order and accumulates field counts", () => {
    const result = mergeDocumentDesensitizationResults([
      {
        redactedMarkdown: "第一段：张某\n",
        replacementCount: 1,
        fields: [{ title: "姓名", count: 1, notes: "" }],
        summary: "第1块完成",
      },
      {
        redactedMarkdown: "第二段：李某",
        replacementCount: 2,
        fields: [{ title: "姓名", count: 2, notes: "含疑似人名" }],
        summary: "第2块完成",
      },
    ], "按 2 个分块处理")

    expect(result.redactedMarkdown).toBe("第一段：张某\n第二段：李某")
    expect(result.replacementCount).toBe(3)
    expect(result.fields).toEqual([{ title: "姓名", count: 3, notes: "含疑似人名" }])
    expect(result.summary).toContain("按 2 个分块处理")
  })

  it("marks LLM length-limit failures so callers do not save partial drafts", () => {
    const error = createLlmLengthLimitError()

    expect(error.message).toContain(DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE)
    expect(isLlmLengthLimitError(error)).toBe(true)
    expect(isLlmLengthLimitError(new Error("其他错误"))).toBe(false)
  })

})
