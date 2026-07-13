import { describe, expect, it } from "vitest"
import { validateCaseName } from "@/lib/case-name"

describe("validateCaseName", () => {
  it.each(["", "   ", ".", "..", "A/B", "A\\B", "CON", "con.txt", "LPT9", "案件. "])(
    "rejects unsafe case name %j",
    (name) => {
      expect(validateCaseName(name)).toBeTruthy()
    },
  )

  it.each(["张三诉李四合同纠纷", "2026-01 劳动争议", "CONTRACT"])(
    "accepts safe case name %j",
    (name) => {
      expect(validateCaseName(name)).toBeNull()
    },
  )

  it("counts Unicode characters consistently with the Rust boundary", () => {
    expect(validateCaseName("案".repeat(120))).toBeNull()
    expect(validateCaseName("案".repeat(121))).toContain("120")
    expect(validateCaseName("🦉".repeat(120))).toBeNull()
    expect(validateCaseName("🦉".repeat(121))).toContain("120")
  })
})
