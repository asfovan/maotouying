import { describe, expect, it } from "vitest"

import { buildLegacyDocumentSidecarPath, buildOcrDraftPath } from "@/lib/ocr-draft"

describe("ocr draft helpers", () => {
  it("builds a draft path under drafts using the source filename stem", () => {
    expect(
      buildOcrDraftPath("E:/cases/demo", "E:\\cases\\demo\\contract.pdf"),
    ).toBe("E:/cases/demo/drafts/OCR-contract.pdf.md")
  })

  it("builds the legacy sidecar path next to the source file", () => {
    expect(buildLegacyDocumentSidecarPath("E:\\cases\\demo\\contract.pdf")).toBe(
      "E:/cases/demo/整理 - contract.pdf.md",
    )
  })
})
