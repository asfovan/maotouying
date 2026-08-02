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

  it("covers contracts beyond the former 480000-character limit", () => {
    const text = `合同起点${"字".repeat(500_000)}合同终点`
    const chunks = buildContractTextChunks(text)

    expect(chunks[0]?.text).toContain("合同起点")
    expect(chunks.at(-1)?.text).toContain("合同终点")
    expect(chunks.at(-1)?.end).toBe(text.length)
  })
})
