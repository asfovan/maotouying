import { describe, expect, it } from "vitest"

import { buildContractTextChunks } from "@/lib/contract-review-task"

describe("contract review chunking", () => {
  it("covers the complete contract with deterministic overlap", () => {
    const tailRisk = "附件十二：保证责任不设上限"
    const text = `${"合同正文".repeat(4_000)}${tailRisk}`

    const chunks = buildContractTextChunks(text)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.some((chunk) => chunk.text.includes(tailRisk))).toBe(true)
    expect(chunks[0]).toMatchObject({ start: 0, end: 12_000 })
    expect(chunks[1]?.start).toBe(11_200)
    expect(chunks.at(-1)?.end).toBe(text.length)
  })

  it("rejects oversized contracts instead of sending a truncated subset", () => {
    expect(() => buildContractTextChunks("字".repeat(480_001)))
      .toThrow("超过 480,000 字符安全上限")
  })
})
