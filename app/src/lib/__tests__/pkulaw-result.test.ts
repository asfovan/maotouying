import { describe, expect, it } from "vitest"

import {
  extractPkulawMarkdown,
  formatPkulawResultMarkdown,
  normalizePkulawResult,
} from "@/lib/pkulaw-result"

describe("PKULAW result normalization", () => {
  it("parses stringified Data.Rows and uses the reported total", () => {
    const result = normalizePkulawResult("get_law_list", {
      data: {
        Data: JSON.stringify({
          Rows: [
            {
              Title: "中华人民共和国民法典",
              Timeliness: "现行有效",
              Effectiveness: "法律",
              IssueDepartment: "全国人民代表大会",
              Link: "https://example.com/law/1",
            },
          ],
          Total: 1,
        }),
      },
      text: null,
    })

    expect(result.items).toHaveLength(1)
    expect(result.total).toBe(1)
    expect(result.items[0]).toMatchObject({
      title: "中华人民共和国民法典",
      badges: ["现行有效"],
      sourceUrl: "https://example.com/law/1",
    })
    expect(result.items[0].metadata).toEqual(expect.arrayContaining([
      { label: "发布机关", value: "全国人民代表大会" },
      { label: "效力位阶", value: "法律" },
    ]))
    expect(result.rawFallback).toBeUndefined()
  })

  it("parses doubly encoded Result.Rows and never reports fewer than loaded items", () => {
    const encoded = JSON.stringify(JSON.stringify({
      Result: {
        Rows: [
          { Title: "案例一", CaseNO: "（2024）测1号" },
          { Title: "案例二", CaseNO: "（2024）测2号" },
        ],
        Total: 0,
      },
    }))

    const result = normalizePkulawResult("get_case_list", {
      data: null,
      text: encoded,
    })

    expect(result.items.map((item) => item.title)).toEqual(["案例一", "案例二"])
    expect(result.total).toBe(2)
  })

  it("normalizes a single article nested in a stringified data field", () => {
    const result = normalizePkulawResult("get_article", {
      data: {
        data: JSON.stringify({
          Title: "中华人民共和国民法典",
          Number: "第二条",
          FullText: "民法调整平等主体的自然人、法人和非法人组织之间的人身关系和财产关系。",
          Link: "https://example.com/article/2",
        }),
      },
      text: null,
    })

    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      title: "中华人民共和国民法典",
      subtitle: "第二条",
      content: "民法调整平等主体的自然人、法人和非法人组织之间的人身关系和财产关系。",
      sourceUrl: "https://example.com/article/2",
    })
  })

  it("discovers URLs from undocumented link-like fields and embedded text", () => {
    const result = normalizePkulawResult("get_case_list", {
      data: {
        Rows: [
          {
            Title: "链接字段案例",
            ResultAddress: "原文：https://www.pkulaw.com/case/example?id=1",
          },
        ],
      },
      text: null,
    })

    expect(result.items[0].sourceUrl).toBe("https://www.pkulaw.com/case/example?id=1")
  })

  it("formats every loaded item as readable Markdown with linked titles", () => {
    const markdown = formatPkulawResultMarkdown({
      result: {
        items: [
          {
            id: "law-1",
            title: "民法典第二条",
            sourceUrl: "https://example.com/article/2",
            metadata: [{ label: "时效性", value: "现行有效" }],
            content: "法条正文",
          },
        ],
        total: 1,
      },
      queryLabel: "民法典 第二条",
      generatedAt: new Date("2026-08-02T08:00:00+08:00"),
    })

    expect(markdown).toContain("# 北大法宝检索结果")
    expect(markdown).toContain("## 1. [民法典第二条](https://example.com/article/2)")
    expect(markdown).toContain("- 时效性：现行有效")
    expect(markdown).toContain("法条正文")
  })

  it("extracts linked Markdown from official MCP text blocks", () => {
    const markdown = "根据《[中华人民共和国民法典](https://www.pkulaw.com/chl/example.html)》的规定"

    expect(extractPkulawMarkdown({
      data: {
        content: [
          { type: "text", text: markdown },
        ],
      },
      text: null,
    })).toBe(markdown)
  })

  it("extracts linked Markdown from JSON-encoded text blocks", () => {
    const markdown = "第[五百零九条](https://www.pkulaw.com/chl/example.html?tiao=509#tiao_509)"

    expect(extractPkulawMarkdown({
      data: { status: "success" },
      text: JSON.stringify({ type: "text", text: markdown }),
    })).toBe(markdown)
  })
})
