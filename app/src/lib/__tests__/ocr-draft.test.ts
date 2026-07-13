import { describe, expect, it } from "vitest"

import { buildDocumentDraftPath, buildLegacyDocumentSidecarPath } from "@/lib/ocr-draft"

describe("document draft helpers", () => {
  it("builds a draft path under drafts using the source filename", () => {
    expect(
      buildDocumentDraftPath("E:/cases/demo", "E:\\cases\\demo\\contract.pdf"),
    ).toBe("E:/cases/demo/drafts/整理稿/整理 - contract.pdf.md")
  })

  it("mirrors source directories so equal basenames cannot share a draft", () => {
    expect(buildDocumentDraftPath("E:/cases/demo", "E:/cases/demo/materials/a/合同.pdf"))
      .toBe("E:/cases/demo/drafts/整理稿/materials/a/整理 - 合同.pdf.md")
    expect(buildDocumentDraftPath("E:/cases/demo", "E:/cases/demo/evidence/b/合同.pdf"))
      .toBe("E:/cases/demo/drafts/整理稿/evidence/b/整理 - 合同.pdf.md")
  })

  it("builds the legacy sidecar path next to the source file", () => {
    expect(buildLegacyDocumentSidecarPath("E:\\cases\\demo\\contract.pdf")).toBe(
      "E:/cases/demo/整理 - contract.pdf.md",
    )
  })
})
