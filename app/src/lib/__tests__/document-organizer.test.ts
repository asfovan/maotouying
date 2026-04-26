import { describe, expect, it } from "vitest"

import {
  ensureOrganizableDocumentText,
  normalizeOrganizedDocumentMarkdown,
} from "@/lib/document-organizer"

describe("document organizer helpers", () => {
  it("rejects placeholder extraction text", () => {
    expect(() => ensureOrganizableDocumentText("（扫描件，需要 OCR 才能提取文字）")).toThrow(
      "未能提取到可整理的正文",
    )
  })

  it("normalizes fenced markdown responses", () => {
    expect(normalizeOrganizedDocumentMarkdown("```markdown\n# 标题\n\n正文\n```")).toBe("# 标题\n\n正文")
  })

  it("normalizes escaped strong markers and inserts a separating space", () => {
    expect(normalizeOrganizedDocumentMarkdown("\\*\\*原告：\\*\\*杨兵")).toBe("**原告：** 杨兵")
  })

  it("keeps an existing space after the strong marker", () => {
    expect(normalizeOrganizedDocumentMarkdown("**被告：** 田嘉")).toBe("**被告：** 田嘉")
  })
})
