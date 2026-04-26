import { describe, expect, it } from "vitest"
import { formatCaseCreatedAtBeijing } from "@/lib/case-display"

describe("case-display", () => {
  it("formats created time using Beijing time", () => {
    expect(formatCaseCreatedAtBeijing("2026-04-26T12:34:56.000Z")).toBe("2026-04-26 20:34:56")
  })

  it("falls back to the original string when the date is invalid", () => {
    expect(formatCaseCreatedAtBeijing("not-a-date")).toBe("not-a-date")
  })
})
