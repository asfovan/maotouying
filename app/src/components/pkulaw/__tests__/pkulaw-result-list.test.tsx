import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import {
  buildPkulawPaginationItems,
  PKULAW_RESULT_PAGE_SIZE,
  PkulawResultList,
} from "@/components/pkulaw/pkulaw-result-list"

describe("PkulawResultList", () => {
  it("uses five results per local page and compacts long page ranges", () => {
    expect(PKULAW_RESULT_PAGE_SIZE).toBe(5)
    expect(buildPkulawPaginationItems(1, 12)).toEqual([1, 2, 3, 4, 5, "ellipsis", 12])
    expect(buildPkulawPaginationItems(6, 12)).toEqual([1, "ellipsis", 5, 6, 7, "ellipsis", 12])
    expect(buildPkulawPaginationItems(12, 12)).toEqual([1, "ellipsis", 8, 9, 10, 11, 12])
  })

  it("renders only the first five results initially and shows local pagination", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          total: 332,
          items: Array.from({ length: 12 }, (_, index) => ({
            id: `case-${index + 1}`,
            title: `测试案例 ${index + 1}`,
          })),
        }}
      />,
    )

    expect(html).toContain("测试案例 1")
    expect(html).toContain("测试案例 5")
    expect(html).not.toContain("测试案例 6")
    expect(html).toContain("第 1 / 3 页 · 已加载 12 条")
    expect(html).toContain('aria-label="北大法宝检索结果分页"')
    expect(html).toContain('aria-label="转到下一页"')
    expect(html).toContain('aria-current="page"')
    expect(html).toContain("bg-[var(--skill-accent)]")
    expect(html).toContain("text-[11px]")
  })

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

  it("renders article and referee_result variants as separate full-width clamped rows", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          items: [{
            id: "case-2",
            title: "测试案例",
            metadata: [
              { label: "article", value: "引用法条正文" },
              { label: "Referee_Result", value: "裁判结果正文" },
              { label: "法院", value: "测试法院" },
            ],
          }],
        }}
      />,
    )

    expect(html.match(/sm:col-span-2/g)).toHaveLength(2)
    expect(html.match(/line-clamp-4/g)).toHaveLength(2)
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

  it("turns internal MCP failures into a generic call failure instead of a false no-match", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          items: [],
          summary: "调用失败：1 validation error for call[search_case]",
        }}
      />,
    )

    expect(html).not.toContain("validation error")
    expect(html).toContain("北大法宝调用未完成")
    expect(html).toContain("Token、服务权限、套餐额度或网络状态")
    expect(html).not.toContain("未返回匹配结果。")
    expect(html).not.toContain("rounded-full")
  })

  it("shows an explicit quota message when the upstream reports exhausted balance", () => {
    const html = renderToStaticMarkup(
      <PkulawResultList
        result={{
          items: [],
          summary: "调用失败：北大法宝调用额度已用尽，请充值后重试",
        }}
      />,
    )

    expect(html).toContain("北大法宝调用额度不足")
    expect(html).toContain("检查套餐或调用余额")
    expect(html).not.toContain("未返回匹配结果")
  })
})
