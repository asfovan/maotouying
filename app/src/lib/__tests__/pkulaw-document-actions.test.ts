import { describe, expect, it } from "vitest"
import {
  applyPkulawVerificationRecords,
  createPkulawVerificationRecord,
  expandPkulawVerificationSelection,
  hasNewPkulawMarkdownLinks,
  parsePkulawLawItemAuthority,
  resolvePkulawMarkdownSelection,
  type PkulawExtractedCitation,
} from "@/lib/pkulaw-document-actions"
import {
  articleNumberToInteger,
  articleNumberToTiaoNumber,
  articleNumbersMatch,
  lawTitlesMatch,
  parsePkulawVerificationJson,
  serializePkulawVerification,
} from "@/lib/pkulaw-verification"

const claimedCitation: PkulawExtractedCitation = {
  id: "block-0:citation-0",
  blockId: "block-0",
  title: "中华人民共和国民法典",
  articleNumber: "第二条",
  citationText: "《中华人民共和国民法典》第二条",
  claimedText: "民法调整平等主体之间的人身关系和财产关系。",
}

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

  it("matches full and short law titles plus Chinese and numeric article numbers", () => {
    expect(lawTitlesMatch("中华人民共和国民法典", "民法典")).toBe(true)
    expect(lawTitlesMatch("中华人民共和国民法典", "中华人民共和国刑法")).toBe(false)
    expect(articleNumberToInteger("第二条")).toBe(2)
    expect(articleNumberToInteger("第五百七十七条")).toBe(577)
    expect(articleNumberToInteger("第一千二百三十五条")).toBe(1235)
    expect(articleNumberToInteger("第二百二十四条之一")).toBe(224)
    expect(articleNumberToTiaoNumber("第二条之一")).toBe(2.1)
    expect(articleNumberToTiaoNumber("第二条之二")).toBe(2.2)
    expect(articleNumberToTiaoNumber("第二百二十四条之十")).toBeNull()
    expect(articleNumbersMatch("第五百七十七条", "577")).toBe(true)
  })

  it("parses get_law_item_content authority data and Markdown URLs", () => {
    const official = {
      Title: "中华人民共和国民法典",
      FullText: "第二条　民法调整平等主体之间的人身关系和财产关系。",
      Url: "[北大法宝](https://www.pkulaw.com/chl/example.html?way=mcp#tiao_2.0)",
    }
    const inputs = [
      { data: { Message: "成功", Data: official }, text: null },
      { data: null, text: JSON.stringify({ Message: "成功", Data: official }) },
      { data: { content: [{ type: "text", text: JSON.stringify({ Data: official }) }] }, text: null },
    ]

    for (const input of inputs) {
      expect(parsePkulawLawItemAuthority(input, "第二条")).toEqual({
        title: "中华人民共和国民法典",
        articleNumber: "第二条",
        originalText: official.FullText,
        sourceUrl: "https://www.pkulaw.com/chl/example.html?way=mcp#tiao_2.0",
      })
    }
    expect(parsePkulawLawItemAuthority({ data: { Data: null }, text: null }, "第二条"))
      .toBeUndefined()
  })

  it("creates all five persisted verification statuses", () => {
    const authority = {
      title: "中华人民共和国民法典",
      articleNumber: "2",
      originalText: "权威原文",
      sourceUrl: "https://www.pkulaw.com/chl/example.html?tiao=2",
    }
    expect(createPkulawVerificationRecord(claimedCitation, authority, {
      citationId: claimedCitation.id,
      verdict: "consistent",
      reason: "法律含义一致。",
    }).status).toBe("consistent")
    expect(createPkulawVerificationRecord(claimedCitation, authority, {
      citationId: claimedCitation.id,
      verdict: "different",
      reason: "遗漏了适用条件。",
    }).status).toBe("different")
    expect(createPkulawVerificationRecord(
      { ...claimedCitation, claimedText: undefined },
      authority,
      undefined,
    ).status).toBe("citation-only")
    expect(createPkulawVerificationRecord(claimedCitation, undefined, undefined).status)
      .toBe("not-found")
    expect(createPkulawVerificationRecord(claimedCitation, authority, undefined).status)
      .toBe("evaluation-failed")
  })

  it("replaces existing persisted cards on rerun and expands a source selection over its cards", () => {
    const source = "根据《中华人民共和国民法典》第二条，民法调整平等主体之间的人身关系和财产关系。"
    const consistent = createPkulawVerificationRecord(claimedCitation, {
      title: claimedCitation.title,
      articleNumber: "2",
      originalText: "权威原文",
    }, {
      citationId: claimedCitation.id,
      verdict: "consistent",
      reason: "一致。",
    })
    const first = applyPkulawVerificationRecords(source, [{ blockId: "block-0", record: consistent }])
    const selection = expandPkulawVerificationSelection(source + first.slice(source.length) + "\n后文", {
      text: source,
      start: 0,
      end: source.length,
    })
    expect(selection.text).toContain("```pkulaw-verification")

    const different = { ...consistent, status: "different" as const, reason: "有差异。" }
    const second = applyPkulawVerificationRecords(first, [{ blockId: "block-0", record: different }])
    expect(second.match(/```pkulaw-verification/g)).toHaveLength(1)
    const json = /```pkulaw-verification\n([\s\S]*?)\n```/.exec(second)?.[1]
    expect(parsePkulawVerificationJson(json ?? "")?.status).toBe("different")
  })

  it("keeps malformed verification fences as ordinary Markdown", () => {
    const malformed = "```pkulaw-verification\n{not-json}\n```"
    expect(parsePkulawVerificationJson("{not-json}")).toBeNull()
    expect(applyPkulawVerificationRecords(malformed, [])).toBe(malformed)
    expect(serializePkulawVerification(createPkulawVerificationRecord(
      claimedCitation,
      undefined,
      undefined,
    ))).toContain('"status":"not-found"')
  })
})
