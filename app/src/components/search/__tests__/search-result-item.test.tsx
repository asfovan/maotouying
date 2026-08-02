import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { SearchResultItem } from "@/components/search/search-result-item"

describe("SearchResultItem", () => {
  it("keeps a two-pixel gap between the hover surface and divider", () => {
    const html = renderToStaticMarkup(
      <SearchResultItem
        match={{
          file_path: "materials/example.md",
          chunk_index: 0,
          snippet: "搜索命中摘要",
          rank: 1,
        }}
        onOpen={vi.fn()}
      />,
    )

    expect(html).toContain("border-b border-[var(--skill-border)] py-0.5")
    expect(html).toContain("rounded-xl")
  })
})
