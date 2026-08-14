import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"
import { serializePkulawVerification } from "@/lib/pkulaw-verification"

describe("MarkdownContentRenderer", () => {
  it("parses bold labels followed immediately by CJK text", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer
        content={[
          "**法院：**成都市武侯区人民法院",
          "案号：（2023）川0107民初22171号",
          "**案由：**离婚后财产纠纷",
          "**询问时间：**2023年11月1日11时30分",
        ].join("\n")}
      />,
    )

    expect(html).toContain("法院：</strong>成都市武侯区人民法院")
    expect(html).toContain("案由：</strong>离婚后财产纠纷")
    expect(html).toContain("询问时间：</strong>2023年11月1日11时30分")
    expect(html).not.toContain("**法院：**")
  })

  it("does not leak react-markdown's node prop into the DOM", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer
        content={"# 标题\n\n正文 **加粗**。\n\n- 列表\n\n| 字段 | 内容 |\n| --- | --- |\n| 法院 | 成都 |"}
      />,
    )

    expect(html).not.toContain("node=")
  })

  it("draws table borders once by splitting the frame from the inner grid", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content={"| 字段 | 内容 |\n| --- | --- |\n| 法院 | 成都 |"} />,
    )

    // A full border on both the wrapper and every cell is what doubled the outline.
    expect(html).toContain("overflow-hidden rounded-lg border")
    expect(html).toContain("border-b border-r")
    expect(html).toContain("last:border-r-0")
    expect(html).not.toMatch(/<t[hd] class="border /)
  })

  it("constrains wide tables and breaks oversized cell content inside the preview", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer
        content={`| 编号 | 超长内容 |\n| --- | --- |\n| 1 | ${"LONG_UNBROKEN_VALUE".repeat(200)} |`}
      />,
    )

    expect(html).toContain("min-w-0 max-w-full overflow-hidden")
    expect(html).toContain("max-w-full overflow-x-auto")
    expect(html).toContain("[overflow-wrap:anywhere]")
    // table-fixed + w-full 会让表格永不超过容器，横向滚动便永远不触发。
    expect(html).not.toContain("table-fixed")
  })

  it("keeps raw HTML tables from OCR inside the container instead of overflowing", () => {
    // GLM-OCR 输出的是 <table border="1"> 这类 raw HTML；本渲染器未启用
    // rehype-raw，它会退化成一整行纯文本（工程量清单是纯数字，无断行机会）。
    const row = Array.from({ length: 40 }, (_, index) => `<td>011702${index}001</td>`).join("")
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content={`<table border="1"><tr>${row}</tr></table>`} />,
    )

    expect(html).toContain("[overflow-wrap:anywhere]")
    expect(html).not.toContain("<table")
  })

  it("preserves existing GFM rendering", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content={"| 字段 | 内容 |\n| --- | --- |\n| 法院 | 成都 |"} />,
    )

    expect(html).toContain("<table")
    expect(html).toContain("<th")
    expect(html).toContain("法院")
  })

  it("exposes scoped surface variables for chat markdown elements", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer
        content={[
          "正文中的 `引用标签`。",
          "",
          "> 引用内容",
          "",
          "| 字段 | 内容 |",
          "| --- | --- |",
          "| 法院 | 成都 |",
        ].join("\n")}
      />,
    )

    expect(html).toContain("var(--markdown-inline-code-background")
    expect(html).toContain("var(--markdown-blockquote-background")
    expect(html).toContain("var(--markdown-table-header-background")
    expect(html).toContain("var(--markdown-table-border")
  })

  it("renders persisted PKULAW verification blocks as linked status cards", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer
        content={serializePkulawVerification({
          version: 1,
          status: "different",
          title: "中华人民共和国民法典",
          articleNumber: "第二条",
          claimedText: "文档中的法条表述。",
          originalText: "第二条　北大法宝权威原文。",
          sourceUrl: "https://www.pkulaw.com/chl/example.html?tiao=2",
          reason: "文档遗漏了重要适用条件。",
        })}
      />,
    )

    expect(html).toContain('data-pkulaw-verification="different"')
    expect(html).toContain("存在差异")
    expect(html).toContain("文档中的法条表述")
    expect(html).toContain("北大法宝权威原文")
    expect(html).toContain('href="https://www.pkulaw.com/chl/example.html?tiao=2"')
    expect(html).toContain("underline")
  })

  it("folds long authority text and falls back to code for a malformed marker", () => {
    const longText = "权威法条原文。".repeat(60)
    const valid = serializePkulawVerification({
      version: 1,
      status: "citation-only",
      title: "中华人民共和国民法典",
      articleNumber: "第五百七十七条",
      originalText: longText,
      reason: "文档仅包含法规名称和条号。",
    })
    const malformed = "```pkulaw-verification\n{not-json}\n```"
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content={`${valid}\n\n${malformed}`} />,
    )

    expect(html).toContain("展开权威原文")
    expect(html).toContain("language-pkulaw-verification")
    expect(html).toContain("{not-json}")
  })
})
