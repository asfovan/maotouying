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
})
