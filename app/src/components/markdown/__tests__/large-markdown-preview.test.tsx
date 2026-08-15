import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { LargeMarkdownPreview } from "@/components/markdown/large-markdown-preview"
import { estimateMarkdownComplexity } from "@/lib/large-markdown"

describe("LargeMarkdownPreview", () => {
  it("renders a read-only warning and leaves distant chunks unloaded", () => {
    const content = Array.from({ length: 3_200 }, (_, index) => `段落 ${index + 1}`).join("\n\n")
    const html = renderToStaticMarkup(
      <LargeMarkdownPreview content={content} complexity={estimateMarkdownComplexity(content)} />,
    )

    expect(html).toContain("只能阅读、不能修改")
    expect(html).toContain("搜索全文内容")
    expect(html).toContain('data-loaded="true"')
    expect(html).toContain('data-loaded="false"')
  })

  it("states the size in words instead of internal render units", () => {
    // 用户是律师，不是这套渲染实现的读者：界面要说"多少字"，不能说
    // "多少个渲染节点""第几块"——那是我们的成本度量，对用户没有意义。
    const content = Array.from({ length: 3_200 }, (_, index) => `段落 ${index + 1}`).join("\n\n")
    const html = renderToStaticMarkup(
      <LargeMarkdownPreview content={content} complexity={estimateMarkdownComplexity(content)} />,
    )

    expect(html).toMatch(/约 [\d.]+ (万|千)?字/)
    for (const jargon of ["渲染节点", "分块", "降级", "阻塞", "节点"]) {
      expect(html).not.toContain(jargon)
    }
  })
})
