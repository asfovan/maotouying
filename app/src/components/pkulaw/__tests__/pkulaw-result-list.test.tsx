import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { PkulawResultList } from "@/components/pkulaw/pkulaw-result-list"

describe("PkulawResultList", () => {
  it("renders flat result rows, hides protocol success messages, and links the title", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          summary: "成功",
          total: 1,
          items: [
            {
              id: "law-1",
              title: "中华人民共和国民法典",
              sourceUrl: "https://example.com/law/1",
              content: "法条正文",
            },
          ],
        }}
      />,
    )

    expect(html).toContain("中华人民共和国民法典")
    expect(html).toContain("打开北大法宝原文")
    expect(html).toContain('href="https://example.com/law/1"')
    expect(html).not.toContain("成功")
    expect(html).not.toContain("<pre")
    expect(html).not.toContain("bg-white")
  })

  it("shows draft and note save actions when item saving is enabled", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          items: [{ id: "law-1", title: "民法典" }],
        }}
        onSaveItem={() => undefined}
      />,
    )

    expect(html).toContain("保存检索结果到草稿")
    expect(html).toContain("保存检索结果到笔记")
  })

  it("renders detailed judicial-case fields full width and clamps them to four lines", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          items: [{
            id: "case-1",
            title: "测试案例",
            sourceUrl: "https://example.com/case/1",
            metadata: [
              { label: "ControversialFocus", value: "很长的争议焦点内容" },
              { label: "法院", value: "测试法院" },
            ],
          }],
        }}
      />,
    )

    expect(html).toContain("sm:col-span-2")
    expect(html).toContain("line-clamp-4")
    expect(html).toContain('href="https://example.com/case/1"')
  })

  it("renders an unparsed text fallback as a normal result row", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          items: [],
          rawFallback: "北大法宝返回的文本内容",
        }}
      />,
    )

    expect(html).toContain("北大法宝返回结果")
    expect(html).toContain("北大法宝返回的文本内容")
    expect(html).not.toContain("<pre")
  })

  it("renders a concise no-match state instead of a fake result row", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          items: [],
          total: 0,
          summary: "已识别到案号，但未匹配到可溯源的北大法宝案例。",
        }}
      />,
    )

    expect(html).toContain("已识别到案号，但未匹配到可溯源的北大法宝案例。")
    expect(html).toContain("当前响应中没有可展示的匹配记录")
    expect(html).not.toContain("结果 1")
    expect(html).not.toContain("min-h-48")
  })
})
