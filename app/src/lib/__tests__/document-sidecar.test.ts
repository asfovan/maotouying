import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/llm-client", () => ({
  streamChat: vi.fn(),
}))

import {
  buildDocumentDraftPath,
  buildDocumentSidecarPath,
  normalizeDocumentMarkdownResponse,
  prependDocumentDisclaimer,
  prepareExtractedContentForRewrite,
  rewriteExtractedDocumentToMarkdown,
  splitDocumentForRewrite,
} from "@/lib/document-sidecar"
import { streamChat } from "@/lib/llm-client"

const makeConfig = () => ({
  provider: "minimax" as const,
  apiKey: "test-key",
  model: "MiniMax-M2.7",
  customEndpoint: "",
  maxContextSize: 204800,
  zhenguoClaudeApiKey: "",
  zhenguoOpenaiApiKey: "",
  zhenguoChannel: "claude" as const,
  zhenguoModel: "claude-opus-4-7",
  zhenguoReasoningEffort: "high" as const,
  ocrEngine: "disabled" as const,
  ocrApiUrl: "https://api.z.ai/api/paas/v4/layout_parsing",
  ocrApiKey: "",
  ocrModel: "glm-ocr",
})

describe("document sidecar helpers", () => {
  beforeEach(() => {
    vi.mocked(streamChat).mockReset()
  })

  it("builds a sidecar markdown path next to the source file", () => {
    expect(buildDocumentSidecarPath("E:\\cases\\demo\\contract.pdf")).toBe(
      "E:/cases/demo/整理 - contract.pdf.md",
    )
  })

  it("builds a draft path under drafts using the source filename", () => {
    expect(
      buildDocumentDraftPath("E:/cases/demo", "E:\\cases\\demo\\contract.pdf"),
    ).toBe("E:/cases/demo/drafts/草稿 - contract.md")
  })

  it("reuses the original source filename when polishing a raw sidecar", () => {
    expect(
      buildDocumentDraftPath("E:/cases/demo", "E:/cases/demo/materials/整理 - contract.pdf.md"),
    ).toBe("E:/cases/demo/drafts/草稿 - contract.md")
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
    expect(prependDocumentDisclaimer("# Title")).toContain("本文件由 AI 基于原始文档提取结果自动整理生成")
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

  it("retries a failed large chunk by splitting it into smaller subchunks", async () => {
    const rewrittenSegments: string[] = []

    vi.mocked(streamChat).mockImplementation(async (_config, messages, callbacks) => {
      const prompt = messages[1]?.content ?? ""
      const chunk = typeof prompt === "string" ? prompt.split("\n\n").at(-1) ?? "" : ""

      if (chunk.length > 7000) {
        callbacks.onError(new Error("Failed to read streaming response: connection reset by peer"))
        return
      }

      rewrittenSegments.push(chunk)
      callbacks.onToken(`## Segment ${rewrittenSegments.length}`)
      callbacks.onDone()
    })

    const result = await rewriteExtractedDocumentToMarkdown({
      config: makeConfig(),
      filePath: "E:/cases/demo/large.pdf",
      extractedContent: "A".repeat(9000),
    })

    expect(rewrittenSegments).toHaveLength(2)
    expect(result).toContain("## Segment 1")
    expect(result).toContain("## Segment 2")
    expect(result).toContain("本文件由 AI 基于原始文档提取结果自动整理生成")
  })
})
