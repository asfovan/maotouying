import { describe, expect, it } from "vitest"
import {
  buildPdfCarouselWindow,
  resolvePdfPageInput,
} from "@/lib/pdf-page-navigation"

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

  it("builds a three-page carousel window around the active page", () => {
    expect(buildPdfCarouselWindow(5, 12)).toEqual({
      pages: [4, 5, 6],
      selectedIndex: 1,
    })
  })

  it("keeps carousel windows inside the document boundaries", () => {
    expect(buildPdfCarouselWindow(1, 12)).toEqual({
      pages: [1, 2],
      selectedIndex: 0,
    })
    expect(buildPdfCarouselWindow(12, 12)).toEqual({
      pages: [11, 12],
      selectedIndex: 1,
    })
    expect(buildPdfCarouselWindow(3, 0)).toEqual({
      pages: [],
      selectedIndex: 0,
    })
  })
})
