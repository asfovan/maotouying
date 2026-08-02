import { describe, expect, it } from "vitest"
import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { serializePkulawVerification } from "@/lib/pkulaw-verification"

describe("draft markdown bridge", () => {
  it("expands PKULAW verification cards for print, HTML and DOCX exports", async () => {
    const originalText = "第二条　民法调整平等主体之间的人身关系和财产关系。".repeat(20)
    const markdown = serializePkulawVerification({
      version: 1,
      status: "consistent",
      title: "中华人民共和国民法典",
      articleNumber: "第二条",
      originalText,
      sourceUrl: "https://www.pkulaw.com/chl/example.html?tiao=2",
      reason: "法律含义一致。",
    })

    const html = await markdownToHtml(markdown)
    expect(html).toContain('data-pkulaw-verification="consistent"')
    expect(html).toContain(originalText)
    expect(html).toContain('href="https://www.pkulaw.com/chl/example.html?tiao=2"')
    expect(html).not.toContain("pkulaw-verification\n")
  })
})
