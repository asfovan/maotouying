import { describe, expect, it } from "vitest"
import {
  hasNewPkulawMarkdownLinks,
  resolvePkulawMarkdownSelection,
} from "@/lib/pkulaw-document-actions"

describe("pkulaw document actions", () => {
  it("uses exact source-editor offsets when available", () => {
    const content = "前文\n《民法典》第二条\n后文"
    const start = content.indexOf("《民法典》")

    expect(resolvePkulawMarkdownSelection(content, {
      text: "《民法典》第二条",
      start,
      end: start + "《民法典》第二条".length,
    })).toEqual({
      text: "《民法典》第二条",
      start,
      end: start + "《民法典》第二条".length,
    })
  })

  it("locates a unique rich-editor Markdown selection", () => {
    expect(resolvePkulawMarkdownSelection("甲\n\n**乙**\n\n丙", {
      text: "\n**乙**\n",
    })).toEqual({ text: "\n**乙**\n", start: 2, end: 9 })
  })

  it("rejects an ambiguous rich-editor selection", () => {
    expect(() => resolvePkulawMarkdownSelection("相同\n相同", { text: "相同" }))
      .toThrow("无法在当前 Markdown 中唯一定位选区")
  })

  it("only treats newly added PKULAW Markdown links as a conversion", () => {
    const source = "根据《中华人民共和国民法典》第五百零九条的规定"
    const transformed = "根据《[中华人民共和国民法典](https://www.pkulaw.com/chl/example.html)》第[五百零九条](https://www.pkulaw.com/chl/example.html?tiao=509#tiao_509)的规定"

    expect(hasNewPkulawMarkdownLinks(source, transformed)).toBe(true)
    expect(hasNewPkulawMarkdownLinks(transformed, transformed)).toBe(false)
    expect(hasNewPkulawMarkdownLinks(source, `${source}\n`)).toBe(false)
  })
})
