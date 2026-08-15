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

    expect(html).toContain("只读分块预览")
    expect(html).toContain("搜索全文并跳转到尚未加载的分块")
    expect(html).toContain('data-loaded="true"')
    expect(html).toContain('data-loaded="false"')
  })
})
