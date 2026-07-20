import { describe, expect, it } from "vitest"
import { resolvePdfPageInput } from "@/lib/pdf-page-navigation"

describe("PDF page navigation", () => {
  it("accepts a page inside the document range", () => {
    expect(resolvePdfPageInput("12", 3, 20)).toBe(12)
  })

  it("clamps page numbers to the document range", () => {
    expect(resolvePdfPageInput("0", 3, 20)).toBe(1)
    expect(resolvePdfPageInput("99", 3, 20)).toBe(20)
  })

  it("keeps the current page for empty or invalid input", () => {
    expect(resolvePdfPageInput("", 7, 20)).toBe(7)
    expect(resolvePdfPageInput("abc", 7, 20)).toBe(7)
  })

  it("falls back safely while the document is not loaded", () => {
    expect(resolvePdfPageInput("5", 3, 0)).toBe(1)
  })
})
