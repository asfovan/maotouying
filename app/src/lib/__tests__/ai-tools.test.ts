import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  canonicalizePath: vi.fn(),
  createDirectory: vi.fn(),
  fileExists: vi.fn(),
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
}))

vi.mock("@/commands/fs", () => ({
  canonicalizePath: mocks.canonicalizePath,
  createDirectory: mocks.createDirectory,
  fileExists: mocks.fileExists,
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

vi.mock("@/lib/document-text", () => ({
  UNIFIED_DOCUMENT_READ_EXTENSIONS: new Set(["pdf", "docx", "doc", "xls", "xlsx", "jpg", "jpeg", "png"]),
  readCaseDocumentText: mocks.readCaseDocumentText,
}))

import { useChatStore } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { assertWithinCase, executeToolCall } from "@/lib/ai-tools"
import { getToolDefinitionsForToolset, registerAiTool } from "@/lib/ai-tools/registry"
import { sha256Text } from "@/lib/text-artifacts"
import { clearToolResultRefs, registerToolResultRef } from "@/lib/tool-result-refs"
import { applyPendingPatch, usePendingPatchStore } from "@/stores/pending-patch-store"
import { usePermissionStore } from "@/stores/permission-store"

describe("ai-tools", () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "markdown result",
      source: "ocr",
    })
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
        owner: "assistant",
        onCacheMiss: expect.any(Function),
        onProgress: expect.any(Function),
      }),
    )
    expect(mocks.readFile).not.toHaveBeenCalled()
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

    expect(useChatStore.getState().streamingStatusText).toBe("已命中 OCR 缓存：contract.pdf")
    expect(mocks.readCaseDocumentText).toHaveBeenCalledTimes(1)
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
    mocks.readCaseDocumentText.mockRejectedValue(new Error("wrapper failed"))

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

    expect(mocks.readTextFileRange).toHaveBeenCalledWith("/cases/demo/notes/sample.md", 0, 8192)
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

    expect(mocks.readTextFileRange).toHaveBeenCalledWith("/cases/demo/notes/sample.md", 0, 8192)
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
      8192,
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
      8192,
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
        { name: "a.md", path: "a.md", type: "file", size: 10, ext: ".md" },
        { name: "b.md", path: "b.md", type: "file", size: 11, ext: ".md" },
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
    )

    expect(JSON.parse(result)).toMatchObject({
      tool: "read_file",
      args: { path: "notes/sample.md" },
      result: "hello",
      stale: false,
    })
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
