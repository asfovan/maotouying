import { describe, expect, it } from "vitest"
import { sliceTextByBytes } from "@/lib/ai-tools/shared/common"
import { compactToolResultForBudget } from "@/lib/tool-result-budget"

describe("UTF-8 byte slicing", () => {
  it("round-trips a long CJK string through consecutive byte ranges", () => {
    const original = "中华人民共和国合同法".repeat(2000)
    let offset = 0
    let previousOffset = -1
    let combined = ""

    while (true) {
      const range = sliceTextByBytes(original, offset, 8192)
      expect(range.text).not.toContain("�")
      expect(range.nextOffset).toBeGreaterThan(previousOffset)
      combined += range.text
      previousOffset = range.nextOffset
      if (range.nextOffset === range.totalBytes) break
      offset = range.nextOffset
    }

    expect(combined).toBe(original)
    expect(previousOffset).toBe(new TextEncoder().encode(original).length)
  })

  it("moves an offset inside a continuation byte to the next character", () => {
    expect(sliceTextByBytes("中华人民共和国", 1, 8)).toEqual({
      text: "华人",
      totalBytes: 21,
      nextOffset: 9,
    })
  })

  it("does not introduce replacement characters when compacting tool results", () => {
    const compacted = compactToolResultForBudget("read_file", "案情".repeat(10_000), 8192)
    expect(compacted).not.toContain("�")
    expect(() => JSON.parse(compacted)).not.toThrow()
  })
})
