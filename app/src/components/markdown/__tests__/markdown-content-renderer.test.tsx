import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { CaseFileLinkContext } from "@/components/markdown/case-file-link-context"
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
    expect(html).toContain("w-fit max-w-full overflow-hidden rounded-lg border")
    expect(html).toContain("border-b border-r")
    expect(html).toContain("last:border-r-0")
    expect(html).not.toMatch(/<t[hd] class="border /)
  })

  it("shrinks a narrow table frame to its columns instead of leaving blank space on the right", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content={"| 字段 | 内容 |\n| --- | --- |\n| 法院 | 成都 |"} />,
    )

    expect(html).toContain("w-fit max-w-full")
    expect(html).not.toContain("my-2 min-w-0 max-w-full overflow-hidden")
  })

  it("constrains wide tables and breaks oversized cell content inside the preview", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer
        content={`| 编号 | 超长内容 |\n| --- | --- |\n| 1 | ${"LONG_UNBROKEN_VALUE".repeat(200)} |`}
      />,
    )

    expect(html).toContain("min-w-0 w-fit max-w-full overflow-hidden")
    expect(html).toContain("max-w-full overflow-x-auto")
    expect(html).toContain("[overflow-wrap:anywhere]")
    // table-fixed + w-full 会让表格永不超过容器，横向滚动便永远不触发。
    expect(html).not.toContain("table-fixed")
  })

  it("converts persisted raw HTML tables before rendering without enabling raw HTML", () => {
    // 存量 OCR 缓存和整理稿仍可能是 raw HTML；显示层转换后应走受控的 GFM 表格。
    const row = Array.from({ length: 40 }, (_, index) => `<td>011702${index}001</td>`).join("")
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content={`<table border="1"><tr>${row}</tr></table>`} />,
    )

    expect(html).toContain("<table")
    expect(html).toContain("<th")
    expect(html).toContain("[overflow-wrap:anywhere]")
    expect(html).not.toContain("&lt;table")
  })

  it("leaves malformed persisted tables visible instead of dropping their source", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content={"前文<table><tbody></tbody></table>后文"} />,
    )

    expect(html).toContain("前文")
    expect(html).toContain("&lt;table&gt;")
    expect(html).toContain("后文")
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

  // 公告、客服提示、大文档预览都复用这个渲染器；没有 provider 时绝不能把
  // 行内代码变成可点击的文件芯片。
  it("keeps inline code plain when no case-file linker is provided", () => {
    const html = renderToStaticMarkup(
      <MarkdownContentRenderer content="输出文件：`drafts/起诉状.md`" />,
    )

    expect(html).toContain("var(--markdown-inline-code-background")
    expect(html).not.toContain("<button")
    expect(html).not.toContain("border-dashed")
  })

  it("turns an inline-code case path into a dashed file chip when a linker is provided", () => {
    const linker = {
      resolveInlineCode: (raw: string) => raw === "drafts/起诉状.md"
        ? { path: "drafts/起诉状.md", absolutePath: "/cases/a/drafts/起诉状.md" }
        : null,
      open: () => {},
    }
    const html = renderToStaticMarkup(
      <CaseFileLinkContext.Provider value={linker}>
        <MarkdownContentRenderer content="输出文件：`drafts/起诉状.md`，命令 `npm run build`" />
      </CaseFileLinkContext.Provider>,
    )

    expect(html).toContain("border-dashed")
    expect(html).toContain("起诉状.md")
    // 非路径的行内代码必须原样保留
    expect(html).toContain("npm run build")
    expect(html).toContain("var(--markdown-inline-code-background")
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
