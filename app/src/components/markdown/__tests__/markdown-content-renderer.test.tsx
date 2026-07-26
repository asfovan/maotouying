import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"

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

    expect(html).toContain("<strong>法院：</strong>成都市武侯区人民法院")
    expect(html).toContain("<strong>案由：</strong>离婚后财产纠纷")
    expect(html).toContain("<strong>询问时间：</strong>2023年11月1日11时30分")
    expect(html).not.toContain("**法院：**")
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
})
