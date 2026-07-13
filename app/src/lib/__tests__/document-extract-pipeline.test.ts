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
  maxContextSize: 204800,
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
      extractorVersion: "maotouying-organizer-2026-07-13",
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
    expect(progress).toContain("正文提取完成，正在整理 Markdown 结构...")
  })

  it("rejects organized markdown that is suspiciously short", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "原文".repeat(180),
      source: "native",
    })
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onToken("太短")
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    await expect(
      extractAndOrganizeDocument({
        currentCase,
        filePath: "/cases/demo/materials/contract.pdf",
        llmConfig,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("整理后的 Markdown 内容明显短于提取正文")

    expect(mocks.writeCaseFile).not.toHaveBeenCalled()
  })
})
