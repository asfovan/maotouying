import { describe, expect, it } from "vitest"
import { parseTimelineMarkdown } from "@/lib/timeline-parser"

describe("timeline-parser", () => {
  it("parses nested year/month/day nodes", () => {
    const parsed = parseTimelineMarkdown(`
# 2026年
## 1月
### 1月4日
- 买卖合同签订
- 首付款 50 万元到账
### 1月15日
- 甲公司发出催告函
## 3月
### 3月20日
- 乙公司书面回复拒绝付款
`.trim())

    expect(parsed.unknown).toEqual([])
    expect(parsed.roots).toHaveLength(1)
    expect(parsed.roots[0]).toMatchObject({
      level: 1,
      label: "2026年",
      events: [],
    })
    expect(parsed.roots[0]?.children[0]).toMatchObject({
      level: 2,
      label: "1月",
      events: [],
    })
    expect(parsed.roots[0]?.children[0]?.children[0]).toMatchObject({
      level: 3,
      label: "1月4日",
      events: ["买卖合同签订", "首付款 50 万元到账"],
    })
  })

  it("returns empty collections for blank markdown", () => {
    expect(parseTimelineMarkdown("")).toEqual({
      roots: [],
      unknown: [],
    })
  })

  it("collects unknown-date events separately", () => {
    const parsed = parseTimelineMarkdown(`
# 日期不明
- 某次口头协商
- 某次补充沟通
`.trim())

    expect(parsed.roots).toEqual([])
    expect(parsed.unknown).toEqual(["某次口头协商", "某次补充沟通"])
  })

  it("attaches events directly under level-1 nodes when month headings are absent", () => {
    const parsed = parseTimelineMarkdown(`
# 2025年
- 当事人首次接触
`.trim())

    expect(parsed.roots[0]?.events).toEqual(["当事人首次接触"])
  })

  it("matches 日期不明 headings case-insensitively", () => {
    const parsed = parseTimelineMarkdown(`
# 日期不明
- 无法确认时间的事实
`.trim())

    expect(parsed.unknown).toEqual(["无法确认时间的事实"])
  })

  it("keeps indented bullet lines as event supplements", () => {
    const parsed = parseTimelineMarkdown(`
# 2026年
## 4月
### 4月2日
- 甲方向乙方发送律师函
  - 附件包含付款明细
`.trim())

    expect(parsed.roots[0]?.children[0]?.children[0]?.events[0]).toBe(
      "甲方向乙方发送律师函\n  - 附件包含付款明细",
    )
  })

  it("accepts unordered list markers normalized by the rich editor", () => {
    const parsed = parseTimelineMarkdown(`
# 2026年
## 4月
### 4月2日
* 甲方向乙方发送律师函
  * 附件包含付款明细
+ 第二份付款凭证已经提交
`.trim())

    expect(parsed.roots[0]?.children[0]?.children[0]?.events).toEqual([
      "甲方向乙方发送律师函\n  * 附件包含付款明细",
      "第二份付款凭证已经提交",
    ])
  })
})
