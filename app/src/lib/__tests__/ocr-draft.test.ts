import { describe, expect, it } from "vitest"

import { buildDocumentDraftPath, buildLegacyDocumentSidecarPath } from "@/lib/ocr-draft"

describe("document draft helpers", () => {
  it("builds a draft path under drafts using the source filename", () => {
    expect(
      buildDocumentDraftPath("E:/cases/demo", "E:\\cases\\demo\\contract.pdf"),
    ).toBe("E:/cases/demo/drafts/整理 - contract.pdf.md")
  })

  it("builds the legacy sidecar path next to the source file", () => {
    expect(buildLegacyDocumentSidecarPath("E:\\cases\\demo\\contract.pdf")).toBe(
      "E:/cases/demo/整理 - contract.pdf.md",
    )
  })
})
