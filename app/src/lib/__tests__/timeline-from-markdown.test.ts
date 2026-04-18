import { describe, expect, it } from "vitest"
import { parseTimelineFromMarkdown } from "@/lib/timeline-from-markdown"
import timelineFixture from "@/lib/__tests__/fixtures/extract-timeline.md?raw"

describe("timeline-from-markdown", () => {
  it("parses extract_timeline output fixtures", () => {
    const result = parseTimelineFromMarkdown(timelineFixture)

    expect(result.events).toHaveLength(3)
    expect(result.events[0]).toMatchObject({
      date: "2024-03-01",
      dateConfidence: "exact",
      event: "双方签署买卖合同",
    })
    expect(result.events[1]).toMatchObject({
      date: "2024-03",
      dateConfidence: "approx",
    })
    expect(result.events[2]).toMatchObject({
      date: "",
      dateConfidence: "unknown",
    })
  })

  it("splits parties and refs by common separators", () => {
    const result = parseTimelineFromMarkdown(`
| 日期 | 事件 | 涉事当事人 | 关联材料 |
| --- | --- | --- | --- |
| 2024/3/1 | 签约 | 甲方、乙方；丙方 | materials/a.pdf, ./materials/b.pdf |
`)

    expect(result.events[0]?.parties).toEqual(["甲方", "乙方", "丙方"])
    expect(result.events[0]?.refs).toEqual(["materials/a.pdf", "materials/b.pdf"])
  })
})
