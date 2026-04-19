import { describe, expect, it } from "vitest"

import {
  buildDocumentSidecarPath,
  normalizeDocumentMarkdownResponse,
  prependDocumentDisclaimer,
  prepareExtractedContentForRewrite,
  splitDocumentForRewrite,
} from "@/lib/document-sidecar"

describe("document sidecar helpers", () => {
  it("builds a sidecar markdown path next to the source file", () => {
    expect(buildDocumentSidecarPath("E:\\cases\\demo\\contract.pdf")).toBe(
      "E:/cases/demo/整理 - contract.pdf.md",
    )
  })

  it("unwraps fenced markdown responses from the model", () => {
    expect(
      normalizeDocumentMarkdownResponse("```markdown\n# Title\n\nbody\n```"),
    ).toBe("# Title\n\nbody")
  })

  it("keeps plain markdown responses as-is after trimming", () => {
    expect(
      normalizeDocumentMarkdownResponse("\n\n# Title\n\nbody\n\n"),
    ).toBe("# Title\n\nbody")
  })

  it("prepends the disclaimer to generated markdown", () => {
    expect(prependDocumentDisclaimer("# Title")).toContain("免责声明")
    expect(prependDocumentDisclaimer("# Title")).toContain("# Title")
  })

  it("compacts noisy html before sending it to the model", () => {
    expect(
      prepareExtractedContentForRewrite('<div class="a" style="color:red"><p>Hello</p></div>'),
    ).toBe("<div><p>Hello</p></div>")
  })

  it("splits large extracted content into multiple chunks", () => {
    const content = ["A".repeat(12), "B".repeat(12), "C".repeat(12)].join("\n\n")
    expect(splitDocumentForRewrite(content, 20)).toEqual([
      "AAAAAAAAAAAA",
      "BBBBBBBBBBBB",
      "CCCCCCCCCCCC",
    ])
  })
})
