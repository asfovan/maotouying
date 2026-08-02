import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { LegalSearchPanel } from "@/components/pkulaw/legal-search-panel"

describe("LegalSearchPanel", () => {
  it("uses keyword law search without a secondary fuzzy/exact tab", () => {
    const html = renderToStaticMarkup(<LegalSearchPanel compact={false} />)

    expect(html).toContain("法律法规")
    expect(html).toContain("司法案例")
    expect(html).toContain("法条")
    expect(html).toContain("标题关键词")
    expect(html).not.toContain("模糊查找")
    expect(html).not.toContain("精确查找")
  })
})
