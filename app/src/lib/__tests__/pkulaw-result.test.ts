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

  it("keeps detailed judicial-case fields with canonical full-width labels", () => {
    const result = normalizePkulawResult("get_case_list", {
      data: {
        Rows: [{
          Title: "测试案例",
          ControversialFocus: "争议焦点内容",
          Identified: "法院认定内容",
          Ascertain: "法院查明内容",
          CriminalPunish: "刑事处罚内容",
          DefenseViewpoin: "辩护观点内容",
          Article: "引用法条内容",
          RefereeResult: "裁判结果内容",
        }],
      },
      text: null,
    })

    expect(result.items[0].metadata).toEqual(expect.arrayContaining([
      { label: "ControversialFocus", value: "争议焦点内容" },
      { label: "Identified", value: "法院认定内容" },
      { label: "Ascertain", value: "法院查明内容" },
      { label: "CriminalPunish", value: "刑事处罚内容" },
      { label: "DefenseViewpoin", value: "辩护观点内容" },
      { label: "article", value: "引用法条内容" },
      { label: "referee_result", value: "裁判结果内容" },
    ]))
  })

  it("normalizes a single article nested in a stringified data field", () => {
    const result = normalizePkulawResult("get_law_item_content", {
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

  it("renders the complete official law-item response as one detailed law result", () => {
    const result = normalizePkulawResult("get_law_item_content", {
      data: {
        Message: "成功",
        Data: {
          Title: "中华人民共和国长江保护法",
          Url: "[北大法宝](https://www.pkulaw.com/chl/example.html?way=mcp#tiao_93.0)",
          Category: ["环境保护", "环保综合规定"],
          DocumentNO: "中华人民共和国主席令第65号",
          IssueDepartment: ["全国人大常委会"],
          IssueDate: "2020.12.26",
          ImplementDate: "2021.03.01",
          TimelinessDic: ["现行有效"],
          EffectivenessDic: ["法律"],
          FullText: "第九十三条　违反本法规定，造成长江流域生态环境损害的，应当依法承担修复责任。",
        },
      },
      text: null,
    })

    expect(result.items).toHaveLength(1)
    expect(result.total).toBe(1)
    expect(result.items[0]).toMatchObject({
      title: "中华人民共和国长江保护法",
      subtitle: "第九十三条",
      badges: ["现行有效"],
      content: "第九十三条　违反本法规定，造成长江流域生态环境损害的，应当依法承担修复责任。",
      sourceUrl: "https://www.pkulaw.com/chl/example.html?way=mcp#tiao_93.0",
    })
    expect(result.items[0].metadata).toEqual(expect.arrayContaining([
      { label: "法规分类", value: "环境保护、环保综合规定" },
      { label: "文号", value: "中华人民共和国主席令第65号" },
      { label: "发布机关", value: "全国人大常委会" },
      { label: "发布日期", value: "2020.12.26" },
      { label: "施行日期", value: "2021.03.01" },
      { label: "时效性", value: "现行有效" },
      { label: "效力位阶", value: "法律" },
    ]))
    expect(result.items[0].metadata).not.toContainEqual({ label: "Message", value: "成功" })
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

  it("does not count anhao recognition offsets as a traceable case result", () => {
    const result = normalizePkulawResult("anhao_recognition", {
      data: {
        result: [{
          start: 0,
          end: 17,
          text: "（2024）川01民终20934号",
        }],
      },
      text: null,
    })

    expect(result).toMatchObject({
      items: [],
      total: 0,
      summary: "已识别到案号，但未匹配到可溯源的北大法宝案例。",
    })
    expect(result.rawFallback).toBeUndefined()
  })

  it("keeps traceable anhao cases while hiding recognition offsets and duplicate span text", () => {
    const result = normalizePkulawResult("anhao_recognition", {
      data: {
        result: [{
          title: "钟亮、平安银行股份有限公司成都天府支行金融借款合同纠纷民事二审民事裁定书",
          courthouse_name: "四川省成都市中级人民法院",
          decision_date: "2021.11.23",
          caseFlag: "(2021)川01民终20934号",
          end: 11,
          start: 0,
          text: "川01民终20934号",
          url: "https://www.pkulaw.com/pfnl/example.html",
        }],
      },
      text: null,
    })

    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      title: "钟亮、平安银行股份有限公司成都天府支行金融借款合同纠纷民事二审民事裁定书",
      subtitle: "(2021)川01民终20934号",
      content: undefined,
      sourceUrl: "https://www.pkulaw.com/pfnl/example.html",
    })
    expect(result.items[0].metadata).toEqual(expect.arrayContaining([
      { label: "法院", value: "四川省成都市中级人民法院" },
      { label: "裁判日期", value: "2021.11.23" },
    ]))
    const metadataLabels = result.items[0].metadata?.map(({ label }) => label) ?? []
    expect(metadataLabels).not.toContain("start")
    expect(metadataLabels).not.toContain("end")
    expect(metadataLabels).not.toContain("caseFlag")
  })

  it("turns an empty MCP result container into a readable no-match state", () => {
    const result = normalizePkulawResult("anhao_recognition", {
      data: { result: [] },
      text: null,
    })

    expect(result).toMatchObject({
      items: [],
      total: 0,
      summary: "北大法宝未返回该案号对应的案例信息。",
    })
    expect(result.rawFallback).toBeUndefined()
  })

  it("uses an upstream no-match message without exposing its protocol container", () => {
    const result = normalizePkulawResult("get_case_list", {
      data: { Message: "未查询到匹配案例", Data: { Rows: [] } },
      text: null,
    })

    expect(result).toMatchObject({
      items: [],
      total: 0,
      summary: "未查询到匹配案例",
    })
    expect(result.rawFallback).toBeUndefined()
  })

  it("uses an upstream quota message carried in a msg field", () => {
    const result = normalizePkulawResult("search_case", {
      data: { code: 429, msg: "当前北大法宝调用额度已用尽" },
      text: null,
    })

    expect(result).toMatchObject({
      items: [],
      total: 0,
      summary: "当前北大法宝调用额度已用尽",
    })
    expect(result.rawFallback).toBeUndefined()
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

  it("formats a readable no-match summary instead of an empty protocol object", () => {
    const markdown = formatPkulawResultMarkdown({
      result: {
        items: [],
        total: 0,
        summary: "北大法宝未返回该案号对应的案例信息。",
      },
      queryLabel: "（2024）川01民终20934号",
      generatedAt: new Date("2026-08-02T08:00:00+08:00"),
    })

    expect(markdown).toContain("- 结果数量：0 条")
    expect(markdown).toContain("北大法宝未返回该案号对应的案例信息。")
    expect(markdown).not.toContain('"result": []')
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
