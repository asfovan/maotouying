import { describe, expect, it } from "vitest"

import { normalizeExtractedDocumentText } from "@/lib/document-read-strategy"

describe("document-read-strategy", () => {
  it("treats the OCR-required placeholder as empty extracted text", () => {
    expect(normalizeExtractedDocumentText("（扫描件，需要 OCR 才能提取文字）")).toBe("")
  })
})
