import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getFileFingerprint: vi.fn(),
  readFile: vi.fn(),
  writeCaseFileIfFingerprint: vi.fn(),
  invokePkulawTool: vi.fn(),
  collectPkulawStructuredResponse: vi.fn(),
  getEditorDocumentSnapshot: vi.fn(),
  assertWithinCase: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  getFileFingerprint: mocks.getFileFingerprint,
  readFile: mocks.readFile,
  writeCaseFileIfFingerprint: mocks.writeCaseFileIfFingerprint,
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
const fingerprint = { sizeBytes: 100, modifiedNs: 1, sha256: "source" }

describe("PKULAW document action flow", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.assertWithinCase.mockResolvedValue("/case/文书.md")
    mocks.getFileFingerprint.mockResolvedValue(fingerprint)
    mocks.readFile.mockResolvedValue(source)
    mocks.writeCaseFileIfFingerprint.mockResolvedValue({ ...fingerprint, sha256: "updated" })
    mocks.getEditorDocumentSnapshot.mockReturnValue(null)
  })

  it("annotates the original Markdown without creating history versions", async () => {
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
      outputPath: "/case/文书.md",
      changed: true,
    })
    const output = mocks.writeCaseFileIfFingerprint.mock.calls[0]?.[2] as string
    expect(output.startsWith(source)).toBe(true)
    expect(output).toContain('"status":"consistent"')
    expect(mocks.writeCaseFileIfFingerprint).toHaveBeenCalledWith(
      "/case",
      "/case/文书.md",
      output,
      fingerprint,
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

    expect(mocks.writeCaseFileIfFingerprint.mock.calls[0]?.[2]).toContain('"status":"not-found"')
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
    expect(mocks.writeCaseFileIfFingerprint).not.toHaveBeenCalled()
  })

  it("submits only the selected Markdown range for provision verification", async () => {
    const content = `前文\n${source}\n后文`
    const start = content.indexOf(source)
    mocks.readFile.mockResolvedValue(content)
    mocks.collectPkulawStructuredResponse.mockResolvedValueOnce({ citations: [] })

    const result = await runPkulawDocumentAction({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      content,
      selection: { text: source, start, end: start + source.length },
      config: {} as never,
      signal: new AbortController().signal,
    })

    const extractionMessages = mocks.collectPkulawStructuredResponse.mock.calls[0]?.[1]
    expect(JSON.stringify(extractionMessages)).toContain(source)
    expect(JSON.stringify(extractionMessages)).not.toContain("前文")
    expect(JSON.stringify(extractionMessages)).not.toContain("后文")
    expect(result).toMatchObject({ usedSelection: true, changed: false })
  })

  it("adds law links only inside the selected Markdown range", async () => {
    const selected = "根据《中华人民共和国民法典》第二条的规定"
    const linked = "根据《[中华人民共和国民法典](https://www.pkulaw.com/chl/example.html)》第[二条](https://www.pkulaw.com/chl/example.html?tiao=2#tiao_2)的规定"
    const content = `前文\n${selected}\n后文`
    const start = content.indexOf(selected)
    mocks.readFile.mockResolvedValue(content)
    mocks.invokePkulawTool.mockResolvedValue({
      data: { markdown: linked },
      text: null,
      isError: false,
    })

    const result = await runPkulawDocumentAction({
      action: "get_linked_content",
      casePath: "/case",
      filePath: "/case/文书.md",
      content,
      selection: { text: selected, start, end: start + selected.length },
      config: {} as never,
      signal: new AbortController().signal,
    })

    expect(mocks.invokePkulawTool).toHaveBeenCalledWith(
      "get_linked_content",
      { message: selected },
      expect.any(Object),
    )
    expect(result).toMatchObject({
      outputPath: "/case/文书.md",
      usedSelection: true,
      changed: true,
    })
    expect(mocks.writeCaseFileIfFingerprint).toHaveBeenCalledWith(
      "/case",
      "/case/文书.md",
      `前文\n${linked}\n后文`,
      fingerprint,
    )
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

    expect(mocks.writeCaseFileIfFingerprint.mock.calls[0]?.[2]).toContain('"status":"evaluation-failed"')
  })

  it("rejects a file-tree action when the document has unsaved editor content", async () => {
    mocks.getEditorDocumentSnapshot.mockReturnValue({ content: "未保存内容" })

    await expect(runPkulawDocumentAction({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      config: {} as never,
      signal: new AbortController().signal,
    })).rejects.toThrow("当前文档存在未保存修改")
    expect(mocks.writeCaseFileIfFingerprint).not.toHaveBeenCalled()
  })
})
