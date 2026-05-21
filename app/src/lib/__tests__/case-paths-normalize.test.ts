import { describe, expect, it } from "vitest"
import { normalizeToolPathInput } from "@/lib/ai-tools/shared/case-paths"

const CASE_PATH = "/Users/asfos/Documents/猫头鹰案件/张某继承案"

describe("normalizeToolPathInput", () => {
  it("preserves trailing full-width and half-width parentheses (real macOS dir name)", () => {
    const raw = `${CASE_PATH}/materials/郎晓津离婚纠纷案件材料/3、二审：起诉-开庭 郎晓津案件/笔录：一、二审  （离婚案件）`
    expect(normalizeToolPathInput(raw, CASE_PATH)).toBe(raw)
  })

  it("preserves a half-width closing parenthesis used inside a filename", () => {
    const raw = `${CASE_PATH}/drafts/合同(终稿)`
    expect(normalizeToolPathInput(raw, CASE_PATH)).toBe(raw)
  })

  it("preserves a trailing full-width colon mid path (should not get stripped)", () => {
    const raw = `${CASE_PATH}/materials/笔录：`
    expect(normalizeToolPathInput(raw, CASE_PATH)).toBe(raw)
  })

  it("still strips trailing sentence punctuation that leaks in from prose", () => {
    expect(normalizeToolPathInput(`${CASE_PATH}/drafts/note.md，`, CASE_PATH)).toBe(
      `${CASE_PATH}/drafts/note.md`,
    )
    expect(normalizeToolPathInput(`${CASE_PATH}/drafts/note.md。`, CASE_PATH)).toBe(
      `${CASE_PATH}/drafts/note.md`,
    )
  })

  it("still strips a leading @ from chat mentions", () => {
    expect(normalizeToolPathInput("@drafts/note.md", CASE_PATH)).toBe("drafts/note.md")
  })
})
