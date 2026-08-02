import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  fileExists: vi.fn(),
  readFile: vi.fn(),
  writeCaseFile: vi.fn(),
  invokePkulawTool: vi.fn(),
  collectPkulawStructuredResponse: vi.fn(),
  saveVersionContent: vi.fn(),
  getEditorDocumentSnapshot: vi.fn(),
  assertWithinCase: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  fileExists: mocks.fileExists,
  readFile: mocks.readFile,
  writeCaseFile: mocks.writeCaseFile,
}))
vi.mock("@/lib/pkulaw-mcp-client", () => ({
  invokePkulawTool: mocks.invokePkulawTool,
}))
vi.mock("@/lib/pkulaw-llm", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/pkulaw-llm")>()
  return {
    ...original,
    collectPkulawStructuredResponse: mocks.collectPkulawStructuredResponse,
  }
})
vi.mock("@/lib/draft-versions", () => ({
  saveVersionContent: mocks.saveVersionContent,
}))
vi.mock("@/stores/editor-session-store", () => ({
  getEditorDocumentSnapshot: mocks.getEditorDocumentSnapshot,
}))
vi.mock("@/lib/ai-tools/shared/case-paths", () => ({
  assertWithinCase: mocks.assertWithinCase,
}))

import { runPkulawDocumentAction } from "@/lib/pkulaw-document-actions"

const source = "根据《民法典》第二条，民法调整平等主体之间的人身关系和财产关系。"
const extraction = {
  citations: [{
    block_id: "block-0",
    title: "中华人民共和国民法典",
    article_number: "第二条",
    citation_text: "《民法典》第二条",
    claimed_text: "民法调整平等主体之间的人身关系和财产关系。",
  }],
}
const authority = {
  Message: "成功",
  Data: {
    Title: "中华人民共和国民法典",
    FullText: "第二条　民法调整平等主体之间的人身关系和财产关系。",
    Url: "[北大法宝](https://www.pkulaw.com/chl/example.html?way=mcp#tiao_2.0)",
  },
}

describe("PKULAW document action flow", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.assertWithinCase.mockResolvedValue("/case/文书.md")
    mocks.fileExists.mockResolvedValue(false)
    mocks.writeCaseFile.mockResolvedValue(undefined)
    mocks.saveVersionContent.mockResolvedValue({ id: "v1" })
    mocks.getEditorDocumentSnapshot.mockReturnValue(null)
  })

  it("annotates without rewriting Markdown and saves before/after versions", async () => {
    mocks.collectPkulawStructuredResponse
      .mockResolvedValueOnce(extraction)
      .mockResolvedValueOnce({
        evaluations: [{
          citation_id: "block-0:citation-0",
          verdict: "consistent",
          reason: "法律含义一致。",
        }],
      })
    mocks.invokePkulawTool.mockResolvedValue({
      data: authority,
      text: null,
      isError: false,
    })

    const result = await runPkulawDocumentAction({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      content: source,
      config: {} as never,
      signal: new AbortController().signal,
    })

    expect(mocks.invokePkulawTool).toHaveBeenCalledWith(
      "get_law_item_content",
      {
        title: "中华人民共和国民法典",
        tiao_num: 2,
      },
      expect.any(Object),
    )
    const argumentsValue = mocks.invokePkulawTool.mock.calls[0]?.[1]
    expect(JSON.stringify(argumentsValue)).not.toContain(source)

    expect(result).toMatchObject({
      outputPath: "/case/文书-法条校验.md",
      changed: true,
      savedToVersionHistory: true,
    })
    const output = mocks.writeCaseFile.mock.calls[0]?.[2] as string
    expect(output.startsWith(source)).toBe(true)
    expect(output).toContain('"status":"consistent"')
    expect(mocks.saveVersionContent).toHaveBeenNthCalledWith(
      1,
      "/case/文书-法条校验.md",
      "法条校验 · 校验前",
      source,
    )
    expect(mocks.saveVersionContent).toHaveBeenNthCalledWith(
      2,
      "/case/文书-法条校验.md",
      "法条校验 · 校验后",
      output,
    )
  })

  it("creates a red not-found card for an empty MCP result", async () => {
    mocks.collectPkulawStructuredResponse.mockResolvedValueOnce(extraction)
    mocks.invokePkulawTool.mockResolvedValue({ data: { Message: "未查询到", Data: null }, text: null, isError: false })

    await runPkulawDocumentAction({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      content: source,
      config: {} as never,
      signal: new AbortController().signal,
    })

    expect(mocks.writeCaseFile.mock.calls[0]?.[2]).toContain('"status":"not-found"')
    expect(mocks.collectPkulawStructuredResponse).toHaveBeenCalledTimes(1)
  })

  it("does not create a file when no citation is extracted", async () => {
    mocks.collectPkulawStructuredResponse.mockResolvedValueOnce({ citations: [] })

    const result = await runPkulawDocumentAction({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      content: source,
      config: {} as never,
      signal: new AbortController().signal,
    })

    expect(result.changed).toBe(false)
    expect(result.outputPath).toBeNull()
    expect(mocks.invokePkulawTool).not.toHaveBeenCalled()
    expect(mocks.writeCaseFile).not.toHaveBeenCalled()
  })

  it("degrades an invalid semantic evaluation to a yellow card", async () => {
    mocks.collectPkulawStructuredResponse
      .mockResolvedValueOnce(extraction)
      .mockResolvedValueOnce({ evaluations: [{ verdict: "unknown" }] })
    mocks.invokePkulawTool.mockResolvedValue({ data: authority, text: null, isError: false })

    await runPkulawDocumentAction({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      content: source,
      config: {} as never,
      signal: new AbortController().signal,
    })

    expect(mocks.writeCaseFile.mock.calls[0]?.[2]).toContain('"status":"evaluation-failed"')
  })
})
