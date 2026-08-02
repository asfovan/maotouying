import { describe, expect, it } from "vitest"

import { buildTimelineTextChunks } from "@/lib/timeline-generator"

describe("timeline text chunking", () => {
  it("keeps content after the former 1500-character cutoff", () => {
    const marker = "2026年7月13日签署补充协议"
    const text = `${"前文".repeat(900)}${marker}${"后文".repeat(6_000)}`

    const chunks = buildTimelineTextChunks(text)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.some((chunk) => chunk.text.includes(marker))).toBe(true)
    expect(chunks.at(-1)?.end).toBe(text.length)
  })

  it("uses deterministic 12000-character chunks with 800-character overlap", () => {
    const text = "字".repeat(20_000)

    const chunks = buildTimelineTextChunks(text)

    expect(chunks[0]).toMatchObject({ index: 0, start: 0, end: 12_000 })
    expect(chunks[1]).toMatchObject({ index: 1, start: 11_200, end: 20_000 })
    expect(chunks[0]?.text.slice(-800)).toBe(chunks[1]?.text.slice(0, 800))
  })

  it("covers documents beyond the former 480000-character limit", () => {
    const text = `起点${"字".repeat(500_000)}终点`
    const chunks = buildTimelineTextChunks(text)

    expect(chunks[0]?.text).toContain("起点")
    expect(chunks.at(-1)?.text).toContain("终点")
    expect(chunks.at(-1)?.end).toBe(text.length)
  })
})
