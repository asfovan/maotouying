import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LlmConfig } from "@/stores/app-store"
import type { Case } from "@/types/case"

const mocks = vi.hoisted(() => ({
  fileExists: vi.fn(),
  getFileFingerprint: vi.fn(),
  readFile: vi.fn(),
  writeCaseFile: vi.fn(),
  readJsonFile: vi.fn(),
  writeJsonFile: vi.fn(),
  readCaseDocumentText: vi.fn(),
  streamChat: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  fileExists: mocks.fileExists,
  getFileFingerprint: mocks.getFileFingerprint,
  readFile: mocks.readFile,
  writeCaseFile: mocks.writeCaseFile,
}))

vi.mock("@/lib/json-file-store", () => ({
  readJsonFile: mocks.readJsonFile,
  writeJsonFile: mocks.writeJsonFile,
}))

vi.mock("@/lib/document-text", () => ({
  readCaseDocumentText: mocks.readCaseDocumentText,
}))

vi.mock("@/lib/llm-client", () => ({
  streamChat: mocks.streamChat,
}))

import { extractAndOrganizeDocument } from "@/lib/document-extract-pipeline"

const currentCase: Case = {
  name: "Demo",
  path: "/cases/demo",
  createdAt: "2024-01-01T00:00:00.000Z",
}

const llmConfig = {
  apiKeys: {
    openai: "test-key",
    anthropic: "",
    glm: "",
    minimax: "",
    deepseek: "",
  },
  maxInputContextTokens: 204800,
  selectedProvider: "openai",
  selectedModel: "gpt-5.6-luna",
  thinkingLevel: "off",
  ocrApiUrl: "",
  ocrModel: "",
} as LlmConfig

const sourceFingerprint = {
  sizeBytes: 42,
  modifiedNs: "1234567890",
  sha256: "c".repeat(64),
}

describe("document-extract-pipeline", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fileExists.mockResolvedValue(false)
    mocks.getFileFingerprint.mockResolvedValue(sourceFingerprint)
    mocks.readFile.mockResolvedValue("# Existing markdown")
    mocks.writeCaseFile.mockResolvedValue(undefined)
    mocks.readJsonFile.mockResolvedValue(null)
    mocks.writeJsonFile.mockResolvedValue(undefined)
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "原始正文第一段。\n原始正文第二段。",
      source: "native",
    })
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onToken("# 整理后正文\n\n原始正文第一段。\n\n原始正文第二段。")
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })
  })

  it("reuses an existing organized draft before extracting again", async () => {
    mocks.fileExists.mockResolvedValue(true)
    mocks.readFile.mockResolvedValue("# 已整理正文")
    mocks.readJsonFile.mockResolvedValue({
      schemaVersion: 1,
      extractorVersion: "maotouying-organizer-2026-08-02-long-document-1",
      sourceRelativePath: "materials/contract.pdf",
      sourceFingerprint,
      createdAt: "2026-07-13T00:00:00.000Z",
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig,
      signal: new AbortController().signal,
    })

    expect(result).toEqual({
      organizedMarkdown: "# 已整理正文",
      organizedFilePath: "/cases/demo/drafts/整理稿/materials/整理 - contract.pdf.md",
      source: "cache-file",
    })
    expect(mocks.readCaseDocumentText).not.toHaveBeenCalled()
    expect(mocks.streamChat).not.toHaveBeenCalled()
    expect(mocks.writeCaseFile).not.toHaveBeenCalled()
  })

  it("does not reuse an organized draft when source fingerprint metadata is stale", async () => {
    mocks.fileExists.mockResolvedValue(true)
    mocks.readJsonFile.mockResolvedValue({
      schemaVersion: 1,
      extractorVersion: "maotouying-organizer-2026-07-13",
      sourceRelativePath: "materials/contract.pdf",
      sourceFingerprint: {
        ...sourceFingerprint,
        sha256: "d".repeat(64),
      },
      createdAt: "2026-07-13T00:00:00.000Z",
    })
    const progress: string[] = []

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig,
      signal: new AbortController().signal,
      onProgress: (message) => progress.push(message),
    })

    expect(result.source).toBe("fresh")
    expect(progress).toContain("已有整理稿与当前源文件不匹配，正在重新整理...")
    expect(mocks.readCaseDocumentText).toHaveBeenCalledTimes(1)
    expect(mocks.writeCaseFile).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/drafts/整理稿/materials/整理 - contract.pdf.md",
      expect.any(String),
      true,
    )
  })

  it("skips organization for direct markdown and txt inputs", async () => {
    mocks.readFile.mockResolvedValue("# 原始 Markdown\n\n张三")

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/source.md",
      llmConfig,
      signal: new AbortController().signal,
    })

    expect(result).toEqual({
      organizedMarkdown: "# 原始 Markdown\n\n张三",
      organizedFilePath: "/cases/demo/materials/source.md",
      source: "fresh",
    })
    expect(mocks.fileExists).not.toHaveBeenCalled()
    expect(mocks.streamChat).not.toHaveBeenCalled()
    expect(mocks.writeCaseFile).not.toHaveBeenCalled()
  })

  it("extracts, organizes and writes a fresh markdown draft", async () => {
    const progress: string[] = []

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig,
      signal: new AbortController().signal,
      onProgress: (message) => progress.push(message),
    })

    expect(result).toEqual({
      organizedMarkdown: "# 整理后正文\n\n原始正文第一段。\n\n原始正文第二段。",
      organizedFilePath: "/cases/demo/drafts/整理稿/materials/整理 - contract.pdf.md",
      source: "fresh",
    })
    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        owner: "document-desensitization",
        bumpDataVersion: true,
      }),
    )
    expect(mocks.writeCaseFile).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/drafts/整理稿/materials/整理 - contract.pdf.md",
      "# 整理后正文\n\n原始正文第一段。\n\n原始正文第二段。",
      false,
    )
    expect(mocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/organized-drafts/materials/contract.pdf.json",
      expect.objectContaining({
        sourceRelativePath: "materials/contract.pdf",
        sourceFingerprint,
      }),
    )
    expect(progress).toContain("正在提取正文（OCR/解析）...")
    expect(progress).toContain("正文提取完成，准备整理 1 段...")
    expect(progress).toContain("正在整理 1/1 段...")
  })

  it("organizes long documents in ordered chunks with at most three concurrent requests", async () => {
    const sourceText = "原文".repeat(13_000)
    let active = 0
    let maxActive = 0
    const progress: string[] = []

    mocks.readCaseDocumentText.mockResolvedValue({ text: sourceText, source: "ocr" })
    mocks.streamChat.mockImplementation(async (_config, messages, callbacks) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      const userMessage = String(messages[1]?.content ?? "")
      const segment = userMessage.match(/当前分段：(\d+)\/(\d+)/)?.[1] ?? "1"
      const extracted = userMessage.match(/\[原始正文开始\]\n([\s\S]*?)\n\[原始正文结束\]/)?.[1] ?? ""
      await new Promise((resolve) => setTimeout(resolve, (4 - Number(segment)) * 5))
      callbacks.onToken(`## 分段 ${segment}\n\n${extracted}`)
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
      active -= 1
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/long.pdf",
      llmConfig,
      signal: new AbortController().signal,
      onProgress: (message) => progress.push(message),
    })

    expect(mocks.streamChat).toHaveBeenCalledTimes(3)
    expect(maxActive).toBe(3)
    expect(result.organizedMarkdown.indexOf("## 分段 1"))
      .toBeLessThan(result.organizedMarkdown.indexOf("## 分段 2"))
    expect(result.organizedMarkdown.indexOf("## 分段 2"))
      .toBeLessThan(result.organizedMarkdown.indexOf("## 分段 3"))
    expect(progress).toContain("正文提取完成，准备整理 3 段...")
    expect(progress).toContain("正在整理 3/3 段...")
    expect(mocks.writeCaseFile).toHaveBeenCalledTimes(1)
  })

  it("does not save partial organized text when one chunk fails", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "原文".repeat(13_000),
      source: "ocr",
    })
    let callIndex = 0
    mocks.streamChat.mockImplementation(async (_config, messages, callbacks) => {
      callIndex += 1
      if (callIndex === 2) {
        callbacks.onError(new Error("chunk failed"))
        return
      }
      const userMessage = String(messages[1]?.content ?? "")
      const extracted = userMessage.match(/\[原始正文开始\]\n([\s\S]*?)\n\[原始正文结束\]/)?.[1] ?? ""
      callbacks.onToken(extracted)
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    await expect(extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/long.pdf",
      llmConfig,
      signal: new AbortController().signal,
    })).rejects.toThrow("chunk failed")

    expect(mocks.writeCaseFile).not.toHaveBeenCalled()
    expect(mocks.writeJsonFile).not.toHaveBeenCalled()
  })

  it("preserves the complete extracted text when organized markdown is suspiciously short", async () => {
    const sourceText = "原文".repeat(180)
    mocks.readCaseDocumentText.mockResolvedValue({
      text: sourceText,
      source: "native",
    })
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onToken("太短")
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const progress: string[] = []
    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig,
      signal: new AbortController().signal,
      onProgress: (message) => progress.push(message),
    })

    expect(result).toEqual(expect.objectContaining({
      organizedMarkdown: sourceText,
      usedSourceFallback: true,
    }))
    expect(progress).toContain("模型整理结果不完整，正在保留完整提取正文...")
    expect(mocks.writeCaseFile).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/drafts/整理稿/materials/整理 - contract.pdf.md",
      sourceText,
      false,
    )
    expect(mocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/organized-drafts/materials/contract.pdf.json",
      expect.objectContaining({ usedSourceFallback: true }),
    )
  })

  it("does not count HTML table markup as missing document content", async () => {
    const visibleText = "原始表格正文".repeat(60)
    const htmlTable = `<table>${"<tr><td colspan=\"4\">".repeat(80)}${visibleText}${"</td></tr>".repeat(80)}</table>`
    mocks.readCaseDocumentText.mockResolvedValue({
      text: htmlTable,
      source: "ocr",
    })
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onToken(visibleText)
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/table.pdf",
      llmConfig,
      signal: new AbortController().signal,
    })

    expect(result.organizedMarkdown).toBe(visibleText)
    expect(mocks.writeCaseFile).toHaveBeenCalledTimes(1)
  })
})
