import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  canonicalizePath: vi.fn(),
  createDirectory: vi.fn(),
  fileExists: vi.fn(),
  getPdfFileInfo: vi.fn(),
  listDirectoryEntries: vi.fn(),
  listDirectory: vi.fn(),
  readCaseDocumentText: vi.fn(),
  readFile: vi.fn(),
  readTextFileRange: vi.fn(),
  searchInDirectory: vi.fn(),
  writeCaseFile: vi.fn(),
  writeCaseFileBytes: vi.fn(),
  writeFile: vi.fn(),
  getLlmConfigForOcr: vi.fn(),
  getPdfPageCount: vi.fn(),
  readPdfPagesAsMarkdown: vi.fn(),
  htmlToDocxBytes: vi.fn(),
  docxBytesToBase64: vi.fn(),
  markdownToHtml: vi.fn(),
}))

vi.mock("@/commands/documents", () => ({
  getPdfPageCount: mocks.getPdfPageCount,
  readPdfPagesAsMarkdown: mocks.readPdfPagesAsMarkdown,
}))

vi.mock("@/commands/fs", () => ({
  canonicalizePath: mocks.canonicalizePath,
  createDirectory: mocks.createDirectory,
  fileExists: mocks.fileExists,
  getPdfFileInfo: mocks.getPdfFileInfo,
  listDirectoryEntries: mocks.listDirectoryEntries,
  listDirectory: mocks.listDirectory,
  readFile: mocks.readFile,
  readTextFileRange: mocks.readTextFileRange,
  searchInDirectory: mocks.searchInDirectory,
  writeCaseFile: mocks.writeCaseFile,
  writeCaseFileBytes: mocks.writeCaseFileBytes,
  writeFile: mocks.writeFile,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getLlmConfigForOcr: mocks.getLlmConfigForOcr,
}))

vi.mock("@/lib/draft-export-docx", () => ({
  htmlToDocxBytes: mocks.htmlToDocxBytes,
  docxBytesToBase64: mocks.docxBytesToBase64,
}))

vi.mock("@/lib/draft-markdown-bridge", () => ({
  markdownToHtml: mocks.markdownToHtml,
}))

vi.mock("@/lib/document-text", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/document-text")>(),
  readCaseDocumentText: mocks.readCaseDocumentText,
}))

import { useChatStore } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import {
  assertWithinCase,
  buildMentionContext,
  executeToolCall,
  executeToolCallDetailed,
  getAiToolDefinitions,
} from "@/lib/ai-tools"
import { getToolDefinitionsForToolset, registerAiTool } from "@/lib/ai-tools/registry"
import {
  getReferenceScopeDenial,
  REFERENCE_SCOPE_DENIED,
} from "@/lib/ai-tools/reference-scope"
import { sha256Text } from "@/lib/text-artifacts"
import { clearToolResultRefs, registerToolResultRef } from "@/lib/tool-result-refs"
import { applyPendingPatch, usePendingPatchStore } from "@/stores/pending-patch-store"
import { usePermissionStore } from "@/stores/permission-store"
import { CHAT_PDF_OCR_TIMEOUT_MS } from "@/lib/ai-tools/read-file"

describe("ai-tools", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    clearToolResultRefs()
    useChatStore.getState().reset()
    usePendingPatchStore.setState({ patches: [] })
    usePermissionStore.setState({
      alwaysAllowed: [],
      alwaysAllowedGrantedAt: {},
      sessionDenied: [],
      pendingAsks: [],
      initialized: true,
    })
    useAppStore.setState({
      currentCase: null,
      fileTree: [],
    })
    mocks.canonicalizePath.mockImplementation(async (path: string) => path)
    mocks.fileExists.mockResolvedValue(false)
    mocks.getPdfFileInfo.mockResolvedValue({ sizeBytes: 344_059_572 })
    mocks.createDirectory.mockResolvedValue(undefined)
    mocks.listDirectory.mockResolvedValue([])
    mocks.writeFile.mockResolvedValue(undefined)
    mocks.writeCaseFile.mockResolvedValue(undefined)
    mocks.writeCaseFileBytes.mockResolvedValue(undefined)
    mocks.readFile.mockResolvedValue("plain file")
    mocks.readTextFileRange.mockResolvedValue({
      text: "hello",
      totalBytes: 5,
      nextOffset: 5,
    })
    mocks.getLlmConfigForOcr.mockReturnValue({
      engine: "glm",
      apiUrl: "https://api.example.com/layout_parsing",
      apiKey: "test-key",
      model: "glm-ocr",
    })
    mocks.getPdfPageCount.mockResolvedValue(10)
    mocks.readPdfPagesAsMarkdown.mockResolvedValue({
      markdown: "## 第 1 页\n\npage text",
      usedOcr: true,
      complete: true,
      warnings: [],
    })
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "markdown result",
      source: "ocr",
      complete: true,
      warnings: [],
    })
    mocks.markdownToHtml.mockResolvedValue("<p>正文</p>")
    mocks.htmlToDocxBytes.mockResolvedValue(Uint8Array.from([1, 2, 3]))
    mocks.docxBytesToBase64.mockReturnValue("encoded-docx")
  })

  it("rejects paths outside the current case", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/outside/secret.txt")

    await expect(assertWithinCase("/cases/demo/link.txt", "/cases/demo")).rejects.toThrow("路径越权")
  })

  it("uses the unified document reader for OCR-capable document extensions", async () => {
    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("markdown result")

    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        bumpDataVersion: true,
        casePath: "/cases/demo",
        ocrConfig: {
          engine: "glm",
          apiUrl: "https://api.example.com/layout_parsing",
          apiKey: "test-key",
          model: "glm-ocr",
        },
        allowPartial: true,
        owner: "assistant",
        onCacheMiss: expect.any(Function),
        onProgress: expect.any(Function),
      }),
    )
    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("labels partial unified document reads as incomplete chat context", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "## 第 1 页\n\n已提取正文",
      source: "ocr",
      complete: false,
      warnings: ["第 2 页 OCR 页边界缺失"],
      missingPages: [2],
    })

    const result = await executeToolCall(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
        },
      },
      "/cases/demo",
    )

    expect(result).toContain("正文提取状态：partial")
    expect(result).toContain("缺失页：2")
    expect(result).toContain("第 2 页 OCR 页边界缺失")
    expect(result).toContain("不得视为全文")
    expect(result).toContain("已提取正文")
    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({ allowPartial: true }),
    )
  })

  it("reports byte coverage when a unified non-PDF document is sliced", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "hello",
      source: "native",
      complete: true,
      warnings: [],
    })

    const result = await executeToolCallDetailed(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({
            path: "/cases/demo/materials/contract.docx",
            offset: 0,
            limit: 3,
          }),
        },
      },
      "/cases/demo",
    )

    expect(result.outcome).toMatchObject({
      status: "completed",
      path: "/cases/demo/materials/contract.docx",
      startByte: 0,
      endByte: 3,
      totalBytes: 5,
      payloadComplete: false,
    })
  })

  it("tells the model to read a referenced PDF so cache lookup or paged OCR can run", async () => {
    const context = await buildMentionContext(
      [{
        title: "案卷.pdf",
        path: "/cases/demo/materials/案卷.pdf",
        kind: "file",
      }],
      "/cases/demo",
    )

    expect(context).toContain("普通单点或指定页段问题使用 read_file")
    expect(context).toContain("通读全部内容的意图时使用 run_batch_analysis(scope=file)")
    expect(context).toContain("优先命中已有缓存")
    expect(context).toContain("分页 OCR")
    expect(context).toContain("/cases/demo/materials/案卷.pdf")
    expect(context).toContain("共 10 页")
    expect(context).toContain("328.1 MB")
    expect(context).toContain("唯一允许新增读取")
    expect(mocks.listDirectoryEntries).not.toHaveBeenCalled()
  })

  it("keeps mention context usable when PDF metadata is unavailable", async () => {
    mocks.getPdfFileInfo.mockRejectedValue(new Error("metadata unavailable"))
    mocks.getPdfPageCount.mockRejectedValue(new Error("page count unavailable"))

    const context = await buildMentionContext(
      [{
        title: "待处理案卷.pdf",
        path: "/cases/demo/materials/待处理案卷.pdf",
        kind: "file",
      }],
      "/cases/demo",
    )

    expect(context).toContain("大小未知")
    expect(context).toContain("页数未知")
  })

  it("limits a single file reference to that exact file", async () => {
    const mentionedFiles = [{
      title: "材料A.md",
      path: "/cases/demo/materials/材料A.md",
      kind: "file" as const,
    }]

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/材料A.md" }),
          },
        },
        "/cases/demo",
        { mentionedFiles },
      ),
    ).resolves.toBe("hello")

    const siblingResult = await executeToolCall(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({ path: "/cases/demo/materials/材料B.md" }),
        },
      },
      "/cases/demo",
      { mentionedFiles },
    )
    const scanResult = await executeToolCall(
      {
        function: {
          name: "list_directory",
          arguments: JSON.stringify({ path: "/cases/demo/materials" }),
        },
      },
      "/cases/demo",
      { mentionedFiles },
    )

    expect(JSON.parse(siblingResult)).toMatchObject({
      error: { code: REFERENCE_SCOPE_DENIED },
    })
    expect(JSON.parse(scanResult)).toMatchObject({
      error: {
        code: REFERENCE_SCOPE_DENIED,
        hint: expect.stringContaining("移除当前引用"),
      },
    })
    expect(mocks.readTextFileRange).toHaveBeenCalledTimes(1)
    expect(mocks.listDirectoryEntries).not.toHaveBeenCalled()
  })

  it("allows every explicitly referenced file but rejects files outside the set", async () => {
    const mentionedFiles = [
      { title: "材料A.md", path: "/cases/demo/materials/材料A.md", kind: "file" as const },
      { title: "材料B.md", path: "/cases/demo/evidence/材料B.md", kind: "file" as const },
    ]

    const allowed = await Promise.all(
      mentionedFiles.map((reference) => executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: reference.path }),
          },
        },
        "/cases/demo",
        { mentionedFiles },
      )),
    )
    const denied = await executeToolCall(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({ path: "/cases/demo/materials/材料C.md" }),
        },
      },
      "/cases/demo",
      { mentionedFiles },
    )

    expect(allowed).toEqual(["hello", "hello"])
    expect(JSON.parse(denied)).toMatchObject({ error: { code: REFERENCE_SCOPE_DENIED } })
  })

  it("allows directory references to access their subtree but not sibling directories", async () => {
    const mentionedFiles = [{
      title: "合同材料",
      path: "/cases/demo/materials/contracts",
      kind: "directory" as const,
    }]
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [],
      truncated: false,
      total: 0,
    })
    mocks.searchInDirectory.mockResolvedValue({
      matches: [],
      truncated: false,
      total: 0,
      scanned_files: 0,
      skipped_files: [],
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "list_directory",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contracts/subdir" }),
          },
        },
        "/cases/demo",
        { mentionedFiles },
      ),
    ).resolves.toContain('"entries"')
    await expect(
      executeToolCall(
        {
          function: {
            name: "search_in_directory",
            arguments: JSON.stringify({
              path: "/cases/demo/materials/contracts",
              query: "付款",
            }),
          },
        },
        "/cases/demo",
        { mentionedFiles },
      ),
    ).resolves.toContain('"matches"')

    const denied = await executeToolCall(
      {
        function: {
          name: "list_directory",
          arguments: JSON.stringify({ path: "/cases/demo/materials/correspondence" }),
        },
      },
      "/cases/demo",
      { mentionedFiles },
    )
    expect(JSON.parse(denied)).toMatchObject({ error: { code: REFERENCE_SCOPE_DENIED } })
    expect(mocks.listDirectoryEntries).toHaveBeenCalledTimes(1)
  })

  it("rejects case-wide batch analysis, timeline extraction, and historical result recovery when referenced", async () => {
    const mentionedFiles = [{
      title: "材料A.md",
      path: "/cases/demo/materials/材料A.md",
      kind: "file" as const,
    }]
    const calls = [
      { name: "run_batch_analysis", arguments: { scope: "case", instruction: "逐份摘要" } },
      { name: "run_timeline_extraction", arguments: { scope: "case" } },
      { name: "read_by_ref", arguments: { ref: "ref-old" } },
    ]

    const results = await Promise.all(calls.map((call) => executeToolCall(
      call,
      "/cases/demo",
      { mentionedFiles },
    )))

    for (const result of results) {
      expect(JSON.parse(result)).toMatchObject({ error: { code: REFERENCE_SCOPE_DENIED } })
    }
  })

  it("allows a referenced file to resume its own file-scoped batch task", async () => {
    const mentionedFiles = [{
      title: "1388.pdf",
      path: "/cases/demo/materials/1388.pdf",
      kind: "file" as const,
    }]

    await expect(getReferenceScopeDenial(
      "run_batch_analysis",
      {
        scope: "file",
        path: "/cases/demo/materials/1388.pdf",
        resume_task_id: "batch-current-file",
      },
      { casePath: "/cases/demo", mentionedFiles },
    )).resolves.toBeNull()

    const denied = await getReferenceScopeDenial(
      "run_batch_analysis",
      {
        scope: "file",
        path: "/cases/demo/materials/other.pdf",
        resume_task_id: "batch-other-file",
      },
      { casePath: "/cases/demo", mentionedFiles },
    )
    expect(JSON.parse(denied ?? "{}")).toMatchObject({
      error: { code: REFERENCE_SCOPE_DENIED },
    })
  })

  it("keeps full-file analysis available while hiding directory and history tools", () => {
    const fileOnlyNames = getAiToolDefinitions("general_chat", {
      mentionedFiles: [{
        title: "材料A.md",
        path: "/cases/demo/materials/材料A.md",
        kind: "file",
      }],
    }).map((tool) => tool.function.name)
    const directoryNames = getAiToolDefinitions("general_chat", {
      mentionedFiles: [{
        title: "合同材料",
        path: "/cases/demo/materials/contracts",
        kind: "directory",
      }],
    }).map((tool) => tool.function.name)

    expect(fileOnlyNames).toContain("read_file")
    expect(fileOnlyNames).not.toContain("list_directory")
    expect(fileOnlyNames).not.toContain("search_in_directory")
    expect(fileOnlyNames).toContain("run_batch_analysis")
    expect(fileOnlyNames).not.toContain("read_by_ref")
    expect(directoryNames).toEqual(expect.arrayContaining([
      "read_file",
      "list_directory",
      "search_in_directory",
      "run_batch_analysis",
    ]))
    expect(directoryNames).not.toContain("read_by_ref")
  })

  it("hides chat workflows by default and exposes only the explicit command tool", () => {
    const names = getAiToolDefinitions("general_chat").map((tool) => tool.function.name)
    const contractNames = getAiToolDefinitions("general_chat", {
      workflowCommandTool: "run_contract_review",
    }).map((tool) => tool.function.name)

    expect(names).toContain("read_file")
    expect(names).toContain("list_directory")
    expect(names).toContain("search_in_directory")
    expect(names).not.toContain("run_timeline_extraction")
    expect(names).not.toContain("run_contract_review")
    expect(names).not.toContain("run_document_desensitization")
    expect(contractNames).toContain("run_contract_review")
    expect(contractNames).not.toContain("run_timeline_extraction")
    expect(contractNames).not.toContain("run_document_desensitization")
  })

  it("exposes only the timeline tool for an explicit timeline command", () => {
    const names = getAiToolDefinitions("general_chat", {
      workflowCommandTool: "run_timeline_extraction",
    }).map((tool) => tool.function.name)

    expect(names).toContain("run_timeline_extraction")
    expect(names).not.toContain("run_contract_review")
    expect(names).not.toContain("run_document_desensitization")
  })

  it("keeps workflow tools available to the document task toolset", () => {
    const names = getAiToolDefinitions("document_task").map((tool) => tool.function.name)

    expect(names).toEqual(expect.arrayContaining([
      "run_contract_review",
      "run_timeline_extraction",
      "run_document_desensitization",
    ]))
  })

  it("exposes application web search only to a supported selected model", () => {
    const glmNames = getAiToolDefinitions("general_chat", {
      providerId: "glm",
      selectedModel: "glm-5.1",
      webSearchEnabled: true,
    }).map((tool) => tool.function.name)
    const unsupportedNames = getAiToolDefinitions("general_chat", {
      providerId: "anthropic",
      selectedModel: "claude-opus-4-8",
      webSearchEnabled: true,
    }).map((tool) => tool.function.name)

    expect(glmNames).toContain("web_search")
    expect(unsupportedNames).not.toContain("web_search")
  })

  it("surfaces cache hits without triggering another read path", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "cached markdown",
      source: "cache",
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("cached markdown")

    expect(useChatStore.getState().streamingStatusById.primary).toBe("已命中 OCR 缓存：contract.pdf")
    expect(mocks.readCaseDocumentText).toHaveBeenCalledTimes(1)
  })

  it("automatically reads a large PDF in bounded page windows", async () => {
    mocks.getPdfPageCount.mockResolvedValue(809)
    mocks.readPdfPagesAsMarkdown.mockResolvedValue({
      markdown: "## 第 21 页\n\n分页正文",
      usedOcr: true,
      complete: true,
      warnings: [],
    })

    const result = await executeToolCall(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({
            path: "/cases/demo/materials/large.pdf",
            start_page: 21,
            end_page: 40,
            limit: 65536,
          }),
        },
      },
      "/cases/demo",
    )

    expect(result).toContain("PDF 共 809 页，本次读取第 21-40 页")
    expect(result).toContain("start_page=41")
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledWith(
      "/cases/demo/materials/large.pdf",
      expect.objectContaining({ model: "glm-ocr" }),
      expect.objectContaining({
        casePath: "/cases/demo",
        startPage: 21,
        endPage: 40,
        completeness: "required",
      }),
    )
    expect(mocks.readCaseDocumentText).not.toHaveBeenCalled()
  })

  it("keeps automatic large-PDF preview windows best-effort", async () => {
    mocks.getPdfPageCount.mockResolvedValue(809)

    await executeToolCall(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({ path: "/cases/demo/materials/large.pdf" }),
        },
      },
      "/cases/demo",
    )

    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledWith(
      "/cases/demo/materials/large.pdf",
      expect.objectContaining({ model: "glm-ocr" }),
      expect.objectContaining({
        startPage: 1,
        endPage: 20,
        completeness: "best_effort",
      }),
    )
  })

  it("returns a structured partial outcome beside a PDF page result", async () => {
    mocks.getPdfPageCount.mockResolvedValue(809)
    mocks.readPdfPagesAsMarkdown.mockResolvedValue({
      markdown: "## 第 11 页\n\n正文",
      usedOcr: true,
      complete: false,
      warnings: ["OCR 批次缺少稳定页边界"],
      missingPages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12],
    })

    const result = await executeToolCallDetailed(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({
            path: "/cases/demo/materials/large.pdf",
            start_page: 1,
            end_page: 12,
          }),
        },
      },
      "/cases/demo",
    )

    expect(result.content).toContain("正文提取状态：partial")
    expect(result.outcome).toMatchObject({
      status: "partial",
      recoveryAction: "preprocess_then_resume",
      failureKind: "ocr_incomplete",
      path: "/cases/demo/materials/large.pdf",
      totalPages: 809,
      completedPages: 1,
      coveredPageRanges: [{ startPage: 11, endPage: 11 }],
      missingPages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12],
    })
  })

  it("returns checkpoint pages after the chat OCR wait budget instead of failing read_file", async () => {
    vi.useFakeTimers()
    mocks.getPdfPageCount.mockResolvedValue(92)
    mocks.readPdfPagesAsMarkdown
      .mockImplementationOnce(async (
        _path: string,
        _ocrConfig: unknown,
        options: { signal?: AbortSignal },
      ) => new Promise((_resolve, reject) => {
        options.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"))
        }, { once: true })
      }))
      .mockResolvedValueOnce({
        markdown: "## 第 81 页\n\n已完成正文\n\n## 第 85 页\n\n（本页尚未提取正文，需要 OCR 或重试。）",
        usedOcr: true,
        complete: false,
        warnings: ["仍有 3 页未完成正文提取：85、86、87"],
      })
    const onProgress = vi.fn()

    const pending = executeToolCall(
      {
        function: {
          name: "read_file",
          arguments: JSON.stringify({
            path: "/cases/demo/materials/large.pdf",
            start_page: 81,
            end_page: 92,
            limit: 65536,
          }),
        },
      },
      "/cases/demo",
      { onProgress },
    )

    await vi.advanceTimersByTimeAsync(CHAT_PDF_OCR_TIMEOUT_MS)
    await expect(pending).resolves.toContain("OCR 等待超过 330 秒")
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledTimes(2)
    expect(mocks.readPdfPagesAsMarkdown.mock.calls[1]?.[1]).toBeUndefined()
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({
      userNotice: expect.objectContaining({
        message: expect.stringContaining("建议打开“OCR 预处理”"),
      }),
    }))
    expect(useChatStore.getState().ocrCachingFile).toBeNull()
  })

  it("clears OCR progress after a successful first document read", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "  markdown result  ",
      source: "native",
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.docx" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("  markdown result  ")

    expect(useChatStore.getState().ocrCachingFile).toBeNull()
  })

  it("does not fall back to plain file reads when unified document extraction fails", async () => {
    mocks.readCaseDocumentText.mockImplementation(async (options: { onCacheMiss?: () => void }) => {
      options.onCacheMiss?.()
      throw new Error("wrapper failed")
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
      ),
    ).rejects.toThrow("wrapper failed")

    expect(mocks.readFile).not.toHaveBeenCalled()
    expect(useChatStore.getState().ocrCachingFile).toBeNull()
  })

  it("routes XLSX through the unified document reader instead of preprocess-only logic", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "sheet result",
      source: "native",
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/table.xlsx" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("sheet result")

    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/materials/table.xlsx",
      }),
    )
  })

  it("passes abort signal to unified document reads", async () => {
    const controller = new AbortController()

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
        {
          signal: controller.signal,
        },
      ),
    ).resolves.toContain("markdown result")

    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        signal: controller.signal,
      }),
    )
  })

  it("resolves case-relative paths before reading files", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "notes/sample.md" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith("/cases/demo/notes/sample.md", 0, 32768)
    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("parses XML parameter markup when a provider puts it in tool arguments", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: [
              "<parameter name=\"path\">notes/sample.md</parameter>",
              "<parameter name=\"offset\">128</parameter>",
              "<parameter name=\"limit\">256</parameter>",
            ].join(""),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith("/cases/demo/notes/sample.md", 128, 256)
  })

  it("cleans noisy model path arguments before reading", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "`@notes/sample.md` 这份材料讲了什么？" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith("/cases/demo/notes/sample.md", 0, 32768)
  })

  it("falls back to materials category paths when the model omits the materials prefix", async () => {
    mocks.canonicalizePath.mockImplementation(async (path: string) => {
      if (path === "/cases/demo") return path
      if (path === "/cases/demo/materials/evidence/sample.md") return path
      throw new Error("not found")
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "evidence/sample.md" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith(
      "/cases/demo/materials/evidence/sample.md",
      0,
      32768,
    )
  })

  it("falls back to searching the case tree when the model only passes a basename", async () => {
    mocks.canonicalizePath.mockImplementation(async (path: string) => {
      if (path === "/cases/demo") return path
      if (path === "/cases/demo/materials/evidence/sample.md") return path
      throw new Error("not found")
    })
    useAppStore.setState({
      currentCase: {
        name: "demo",
        path: "/cases/demo",
        createdAt: "2026-05-01T00:00:00.000Z",
      },
      fileTree: [
        {
          name: "materials",
          path: "/cases/demo/materials",
          is_dir: true,
          children: [
            {
              name: "evidence",
              path: "/cases/demo/materials/evidence",
              is_dir: true,
              children: [
                {
                  name: "sample.md",
                  path: "/cases/demo/materials/evidence/sample.md",
                  is_dir: false,
                },
              ],
            },
          ],
        },
      ],
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "sample.md" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith(
      "/cases/demo/materials/evidence/sample.md",
      0,
      32768,
    )
  })

  it("truncates list_directory results by max_entries", async () => {
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [
        { name: "a.md", path: "/cases/demo/a.md", is_dir: false, size: 10 },
        { name: "b.md", path: "/cases/demo/b.md", is_dir: false, size: 11 },
      ],
      truncated: true,
      total: 3,
    })

    const result = await executeToolCall(
      {
        function: {
          name: "list_directory",
          arguments: JSON.stringify({ path: "/cases/demo", max_entries: 2 }),
        },
      },
      "/cases/demo",
    )

    expect(JSON.parse(result)).toEqual({
      entries: [
        { name: "a.md", path: "a.md", type: "file", size: 10, ext: "md" },
        { name: "b.md", path: "b.md", type: "file", size: 11, ext: "md" },
      ],
      truncated: true,
      total: 3,
    })
    expect(mocks.listDirectoryEntries).toHaveBeenCalledWith("/cases/demo", {
      recursive: false,
      maxEntries: 2,
      maxDepth: 1,
    })
  })

  it("returns case-root hint when list_directory hits a non-existent path", async () => {
    mocks.canonicalizePath.mockImplementation(async (path: string) => {
      if (path === "/cases/demo") return "/cases/demo"
      throw new Error(`canonicalize failed: ${path}`)
    })
    mocks.listDirectoryEntries.mockResolvedValueOnce({
      entries: [
        { name: "materials", path: "/cases/demo/materials", is_dir: true },
        { name: "drafts", path: "/cases/demo/drafts", is_dir: true },
      ],
      truncated: false,
      total: 2,
    })

    const result = await executeToolCall(
      {
        function: {
          name: "list_directory",
          arguments: JSON.stringify({ path: "phantom-dir-that-does-not-exist" }),
        },
      },
      "/cases/demo",
    )

    const parsed = JSON.parse(result) as Record<string, unknown>
    expect(parsed.error).toContain("路径不存在")
    expect(parsed.hint).toContain("case_root_entries")
    expect(parsed.case_root_entries).toEqual([
      { name: "materials", path: "materials", type: "dir", size: undefined, ext: undefined },
      { name: "drafts", path: "drafts", type: "dir", size: undefined, ext: undefined },
    ])
  })

  it("passes casePath to directory search so Rust can read global OCR cache", async () => {
    mocks.searchInDirectory.mockResolvedValue({
      matches: [],
      truncated: false,
      total: 0,
      scanned_files: 0,
      skipped_files: [],
    })

    await executeToolCall(
      {
        function: {
          name: "search_in_directory",
          arguments: JSON.stringify({ path: "/cases/demo/materials", query: "付款" }),
        },
      },
      "/cases/demo",
    )

    expect(mocks.searchInDirectory).toHaveBeenCalledWith(
      "/cases/demo/materials",
      "付款",
      false,
      50,
      "/cases/demo",
      {
        signal: undefined,
        onProgress: undefined,
      },
    )
  })

  it("parses DSML parameter markup for directory search arguments", async () => {
    mocks.searchInDirectory.mockResolvedValue({
      matches: [],
      truncated: false,
      total: 0,
      scanned_files: 0,
      skipped_files: [],
    })

    await executeToolCall(
      {
        function: {
          name: "search_in_directory",
          arguments: [
            "<｜DSML｜parameter name=\"path\">materials</｜DSML｜parameter>",
            "<｜DSML｜parameter name=\"query\">付款</｜DSML｜parameter>",
            "<｜DSML｜parameter name=\"case_sensitive\">true</｜DSML｜parameter>",
            "<｜DSML｜parameter name=\"max_results\">5</｜DSML｜parameter>",
          ].join(""),
        },
      },
      "/cases/demo",
    )

    expect(mocks.searchInDirectory).toHaveBeenCalledWith(
      "/cases/demo/materials",
      "付款",
      true,
      5,
      "/cases/demo",
      {
        signal: undefined,
        onProgress: undefined,
      },
    )
  })

  it("passes abort signal and progress callback to directory search", async () => {
    mocks.searchInDirectory.mockResolvedValue({
      matches: [],
      truncated: false,
      total: 0,
      scanned_files: 0,
      skipped_files: [],
    })
    const controller = new AbortController()
    const onProgress = vi.fn()

    await executeToolCall(
      {
        function: {
          name: "search_in_directory",
          arguments: JSON.stringify({ path: "/cases/demo/materials", query: "付款" }),
        },
      },
      "/cases/demo",
      {
        signal: controller.signal,
        onProgress,
      },
    )

    expect(mocks.searchInDirectory).toHaveBeenCalledWith(
      "/cases/demo/materials",
      "付款",
      false,
      50,
      "/cases/demo",
      {
        signal: controller.signal,
        onProgress,
      },
    )
  })

  it("filters registered tools by toolset", () => {
    registerAiTool({
      name: "test_echo_document_task",
      description: "test echo",
      parameters: {
        type: "object",
        properties: {},
      },
      permissions: ["read_case"],
      toolsets: ["document_task"],
      execute: async () => "ok",
    })

    expect(
      getToolDefinitionsForToolset("general_chat").some(
        (tool) => tool.function.name === "test_echo_document_task",
      ),
    ).toBe(false)
    expect(
      getToolDefinitionsForToolset("document_task").some(
        (tool) => tool.function.name === "test_echo_document_task",
      ),
    ).toBe(true)
  })

  it("exposes the default general chat tools through the registry", () => {
    const names = getToolDefinitionsForToolset("general_chat").map((tool) => tool.function.name)

    expect(names).toEqual(
      expect.arrayContaining([
        "read_by_ref",
        "read_file",
        "list_directory",
        "search_in_directory",
        "write_text_file",
        "propose_text_patch",
        "run_document_desensitization",
        "run_contract_review",
        "run_timeline_extraction",
      ]),
    )
  })

  it("reads omitted historical tool results by ref", async () => {
    const ref = await registerToolResultRef({
      conversationId: "conv",
      messageId: "msg",
      casePath: "/cases/demo",
      toolName: "read_file",
      args: { path: "notes/sample.md" },
      result: "hello",
    })
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")

    const result = await executeToolCall(
      {
        function: {
          name: "read_by_ref",
          arguments: JSON.stringify({ ref: ref.refId }),
        },
      },
      "/cases/demo",
      { conversationId: "conv" },
    )

    expect(JSON.parse(result)).toMatchObject({
      tool: "read_file",
      args: { path: "notes/sample.md" },
      result: "hello",
      stale: false,
    })
  })

  it("rejects tool-result refs from another conversation", async () => {
    const ref = await registerToolResultRef({
      conversationId: "conv-a",
      messageId: "msg",
      casePath: "/cases/demo",
      toolName: "read_file",
      args: { path: "notes/sample.md" },
      result: "hello",
    })

    const result = await executeToolCall(
      {
        function: {
          name: "read_by_ref",
          arguments: JSON.stringify({ ref: ref.refId }),
        },
      },
      "/cases/demo",
      { conversationId: "conv-b" },
    )

    expect(JSON.parse(result)).toMatchObject({
      ok: false,
      error: { code: "REF_SCOPE_MISMATCH" },
    })
  })

  it("does not create replay refs for side-effecting tools", async () => {
    await expect(registerToolResultRef({
      conversationId: "conv",
      messageId: "msg",
      casePath: "/cases/demo",
      toolName: "write_text_file",
      args: { path: "drafts/output.md" },
      result: "ok",
    })).rejects.toThrow("REF_TOOL_NOT_REPLAYABLE")
  })

  it("returns REF_NOT_FOUND for unknown refs", async () => {
    const result = await executeToolCall(
      {
        function: {
          name: "read_by_ref",
          arguments: JSON.stringify({ ref: "ref-missing" }),
        },
      },
      "/cases/demo",
    )

    expect(JSON.parse(result)).toMatchObject({
      ok: false,
      error: {
        code: "REF_NOT_FOUND",
      },
    })
  })

  it("creates a new draft with write_text_file and returns a SHA-256 hash", async () => {
    const result = await executeToolCall(
      {
        function: {
          name: "write_text_file",
          arguments: JSON.stringify({
            path: "drafts/摘要.md",
            content: "第一行\r\n第二行",
            mode: "create_draft",
            summary: "案件摘要",
          }),
        },
      },
      "/cases/demo",
    )

    const parsed = JSON.parse(result) as {
      outputPath: string
      relativePath: string
      bytesWritten: number
      sha256After: string
    }

    expect(parsed).toMatchObject({
      outputPath: "/cases/demo/drafts/摘要.md",
      relativePath: "drafts/摘要.md",
      bytesWritten: 19,
      sha256After: await sha256Text("第一行\n第二行"),
    })
    expect(mocks.writeCaseFile).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/drafts/摘要.md",
      "第一行\n第二行",
      false,
    )
  })

  it("keeps Markdown, text, and Docx draft writes available inside a reference scope", async () => {
    const mentionedFiles = [{
      title: "材料A.md",
      path: "/cases/demo/materials/材料A.md",
      kind: "file" as const,
    }]
    const textDrafts = [
      { path: "drafts/引用摘要.md", content: "Markdown 摘要" },
      { path: "drafts/引用摘要.txt", content: "纯文本摘要" },
    ]

    for (const draft of textDrafts) {
      const result = await executeToolCall(
        {
          name: "write_text_file",
          arguments: {
            path: draft.path,
            content: draft.content,
            mode: "create_draft",
            summary: "基于引用生成摘要",
          },
        },
        "/cases/demo",
        { mentionedFiles },
      )
      expect(JSON.parse(result)).toMatchObject({
        relativePath: draft.path,
        mode: "create_draft",
      })
    }

    const docxResult = await executeToolCall(
      {
        name: "write_docx_file",
        arguments: {
          path: "drafts/引用摘要.docx",
          markdown: "# 引用摘要\n\n正文",
          summary: "基于引用生成 Docx",
        },
      },
      "/cases/demo",
      { mentionedFiles },
    )

    expect(JSON.parse(docxResult)).toMatchObject({
      relativePath: "drafts/引用摘要.docx",
      bytesWritten: 3,
    })
    expect(mocks.writeCaseFile).toHaveBeenCalledTimes(2)
    expect(mocks.writeCaseFileBytes).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/drafts/引用摘要.docx",
      "encoded-docx",
    )
  })

  it("rejects write_text_file targets outside drafts and notes for create_draft", async () => {
    await expect(
      executeToolCall(
        {
          function: {
            name: "write_text_file",
            arguments: JSON.stringify({
              path: "materials/摘要.md",
              content: "内容",
              mode: "create_draft",
              summary: "错误位置",
            }),
          },
        },
        "/cases/demo",
      ),
    ).rejects.toThrow("create_draft 只能写入 drafts/ 或 notes/")
  })

  it("creates a pending patch with successful and failed replacements", async () => {
    const content = "甲方：张三\n乙方：李四\n甲方签字：张三"
    const baseSha256 = await sha256Text(content)
    mocks.readFile.mockResolvedValue(content)

    const result = await executeToolCall(
      {
        function: {
          name: "propose_text_patch",
          arguments: JSON.stringify({
            path: "drafts/合同.md",
            baseSha256,
            replacements: [
              { original: "张三", replacement: "某甲", occurrence: "all", reason: "脱敏姓名" },
              { original: "不存在", replacement: "替换", occurrence: "first", reason: "测试失败" },
            ],
            summary: "脱敏合同姓名",
            reviewNotes: [{ severity: "need_review", message: "请核对化名一致性" }],
          }),
        },
      },
      "/cases/demo",
      {
        conversationId: "conv",
        messageId: "msg",
      },
    )

    const parsed = JSON.parse(result) as {
      patchId: string
      replacementsApplied: number
      replacementsFailed: Array<{ index: number; reason: string }>
      diffPreview: string
    }
    const patch = usePendingPatchStore.getState().getPendingPatch(parsed.patchId)

    expect(parsed.replacementsApplied).toBe(1)
    expect(parsed.replacementsFailed).toEqual([{ index: 1, reason: "NOT_FOUND" }])
    expect(parsed.diffPreview).toContain("某甲")
    expect(patch).toMatchObject({
      conversationId: "conv",
      messageId: "msg",
      path: "/cases/demo/drafts/合同.md",
      status: "pending",
      summary: "脱敏合同姓名",
    })
  })

  it("rejects text patches for binary document containers", async () => {
    await expect(
      executeToolCall(
        {
          function: {
            name: "propose_text_patch",
            arguments: JSON.stringify({
              path: "materials/合同.pdf",
              baseSha256: "auto",
              replacements: [{ original: "甲方", replacement: "乙方" }],
              summary: "错误地修改 PDF",
            }),
          },
        },
        "/cases/demo",
      ),
    ).rejects.toThrow("文本补丁只允许纯文本文件")

    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("never creates a generic patch for the protected timeline event source", async () => {
    await expect(
      executeToolCall(
        {
          function: {
            name: "propose_text_patch",
            arguments: JSON.stringify({
              path: ".ZHENGUO/TIMELINE-EVENTS.JSON",
              baseSha256: "auto",
              replacements: [{ original: "旧事件", replacement: "新事件" }],
              summary: "尝试绕过时间线工作流",
            }),
          },
        },
        "/cases/demo",
      ),
    ).rejects.toThrow("时间线事件 JSON 只能通过时间线工作流修改")

    expect(mocks.readFile).not.toHaveBeenCalled()
    expect(usePendingPatchStore.getState().patches).toEqual([])
  })

  it("refuses to apply a stale pending patch targeting the timeline event source", async () => {
    const patchId = usePendingPatchStore.getState().addPendingPatch({
      casePath: "/cases/demo",
      conversationId: "conv",
      messageId: "msg",
      path: "/cases/demo/.zhenguo/timeline-events.json",
      baseSha256: "irrelevant",
      replacements: [{ original: "旧事件", replacement: "新事件" }],
      summary: "历史遗留补丁",
      reviewNotes: [],
      diffPreview: "---",
    })

    await expect(applyPendingPatch(patchId)).resolves.toMatchObject({
      status: "error",
      restored: true,
      message: expect.stringContaining("时间线事件 JSON 只能通过时间线工作流修改"),
    })
    expect(mocks.readFile).not.toHaveBeenCalled()
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it("writes a patch record when applying a pending patch", async () => {
    const content = "甲方：张三"
    const baseSha256 = await sha256Text(content)
    mocks.readFile.mockResolvedValue(content)
    usePermissionStore.setState({
      alwaysAllowed: ["overwrite_draft"],
      alwaysAllowedGrantedAt: { overwrite_draft: Date.now() },
      sessionDenied: [],
      pendingAsks: [],
      initialized: true,
    })
    useAppStore.setState({
      currentCase: {
        name: "demo",
        path: "/cases/demo",
        createdAt: "2026-05-01T00:00:00.000Z",
      },
    })
    const patchId = usePendingPatchStore.getState().addPendingPatch({
      casePath: "/cases/demo",
      conversationId: "conv",
      messageId: "msg",
      path: "/cases/demo/drafts/合同.md",
      baseSha256,
      replacements: [{ original: "张三", replacement: "张某", reason: "脱敏姓名" }],
      summary: "脱敏合同姓名",
      reviewNotes: [{ severity: "need_review", message: "请复核" }],
      diffPreview: "---",
    })

    await expect(applyPendingPatch(patchId)).resolves.toEqual({ status: "applied" })

    expect(mocks.createDirectory).toHaveBeenCalledWith(`/cases/demo/.zhenguo/ai-edits/${patchId}`)
    expect(mocks.writeFile).toHaveBeenCalledWith("/cases/demo/drafts/合同.md", "甲方：张某")
    expect(mocks.writeFile).toHaveBeenCalledWith(
      `/cases/demo/.zhenguo/ai-edits/${patchId}/before/合同.md`,
      content,
    )
    expect(mocks.writeFile).toHaveBeenCalledWith(
      `/cases/demo/.zhenguo/ai-edits/${patchId}/after/合同.md`,
      "甲方：张某",
    )
    const recordCall = mocks.writeFile.mock.calls.find(([path]) =>
      String(path).endsWith("record.json"),
    )
    const record = JSON.parse(String(recordCall?.[1])) as Record<string, unknown>
    expect(record).toMatchObject({
      patchId,
      schemaVersion: 1,
      conversationId: "conv",
      messageId: "msg",
      path: "drafts/合同.md",
      summary: "脱敏合同姓名",
      appliedBy: "user",
      permission: {
        tag: "overwrite_draft",
        decision: "always",
      },
    })
  })
})
