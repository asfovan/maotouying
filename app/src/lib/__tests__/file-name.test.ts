import { describe, expect, it } from "vitest"
import { generateDefaultFilename, sanitizeFilename } from "@/lib/file-name"

describe("file-name", () => {
  it("sanitizes markdown-ish and noisy filename characters", () => {
    expect(sanitizeFilename("`@4. 工商查询 - 企业的\"身份证\"` 企业基本信息都有些什么门道？"))
      .toBe("工商查询 - 企业的 身份证 企业基本信息都有些什么门道？")
  })

  it("generates a clean default filename from conversation title", () => {
    const filename = generateDefaultFilename(
      "irrelevant",
      "`@4. 工商查询 - 企业的\"身份证\".md` 企业基本信息都有些什么门道？",
    )

    expect(filename).not.toContain("`")
    expect(filename).not.toContain("@")
    expect(filename).toContain("工商查询")
  })

  it("removes mention syntax and file extensions for both drafts and notes defaults", () => {
    const filename = generateDefaultFilename(
      "irrelevant",
      "`@12. 处置手段 - 从和解到诉讼.md` 这份材料要点是什么？",
    )

    expect(filename).toContain("处置手段 - 从和解到诉讼")
    expect(filename).not.toContain(".md")
    expect(filename).not.toContain("`")
    expect(filename).not.toContain("@")
  })

  it("aligns notes or drafts markers with the current save target", () => {
    expect(
      generateDefaultFilename("irrelevant", "@notes/ 企业基本信息都有些什么门道？", "drafts"),
    ).toContain("drafts")

    expect(
      generateDefaultFilename("irrelevant", "@drafts/ 起诉状初稿", "notes"),
    ).toContain("notes")
  })
})
