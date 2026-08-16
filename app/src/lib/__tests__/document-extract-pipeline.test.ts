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

import {
  buildDocumentOrganizationChunks,
  extractAndOrganizeDocument,
} from "@/lib/document-extract-pipeline"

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
      extractorVersion: "maotouying-organizer-2026-08-16-pdf-boundary-2",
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
      completionState: "organized",
    })
    expect(mocks.readCaseDocumentText).not.toHaveBeenCalled()
    expect(mocks.streamChat).not.toHaveBeenCalled()
    expect(mocks.writeCaseFile).not.toHaveBeenCalled()
  })

  it("invalidates legacy PDF drafts but keeps legacy non-PDF drafts reusable", async () => {
    mocks.fileExists.mockResolvedValue(true)
    mocks.readFile.mockResolvedValue("# 已整理正文")
    mocks.readJsonFile.mockResolvedValue({
      schemaVersion: 1,
      extractorVersion: "maotouying-organizer-2026-08-02-long-document-1",
      sourceRelativePath: "materials/contract.pdf",
      sourceFingerprint,
      createdAt: "2026-08-02T00:00:00.000Z",
    })

    const pdfResult = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig,
      signal: new AbortController().signal,
    })
    expect(pdfResult.source).toBe("fresh")
    expect(mocks.readCaseDocumentText).toHaveBeenCalledTimes(1)

    vi.clearAllMocks()
    mocks.fileExists.mockResolvedValue(true)
    mocks.getFileFingerprint.mockResolvedValue(sourceFingerprint)
    mocks.readFile.mockResolvedValue("# 已整理 DOCX")
    mocks.readJsonFile.mockResolvedValue({
      schemaVersion: 1,
      extractorVersion: "maotouying-organizer-2026-08-02-long-document-1",
      sourceRelativePath: "materials/contract.docx",
      sourceFingerprint,
      createdAt: "2026-08-02T00:00:00.000Z",
    })

    const docxResult = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.docx",
      llmConfig,
      signal: new AbortController().signal,
    })
    expect(docxResult.source).toBe("cache-file")
    expect(mocks.readCaseDocumentText).not.toHaveBeenCalled()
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
      completionState: "organized",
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
        completionState: "organized",
      }),
    )
    expect(progress).toContain("正在提取正文（OCR/解析）...")
    expect(progress).toContain(
      "正文提取完成，准备整理 1 段（最多 3 段并行） · 模型：OpenAI / gpt-5.6-luna...",
    )
    expect(progress).toContain("正在整理 1/1 段...")
    expect(mocks.streamChat).toHaveBeenCalledWith(
      llmConfig,
      expect.any(Array),
      expect.any(Object),
      expect.objectContaining({
        timeoutMs: null,
        idleTimeoutMs: 5 * 60 * 1000,
        reasoningMode: "disabled",
      }),
    )
  })

  it("organizes long documents with three concurrent requests while preserving chunk order", async () => {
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
      organizationFailurePolicy: "save-source-fallback",
      onProgress: (message) => progress.push(message),
    })

    expect(mocks.streamChat).toHaveBeenCalledTimes(3)
    expect(maxActive).toBe(3)
    expect(result.organizedMarkdown.indexOf("## 分段 1"))
      .toBeLessThan(result.organizedMarkdown.indexOf("## 分段 2"))
    expect(result.organizedMarkdown.indexOf("## 分段 2"))
      .toBeLessThan(result.organizedMarkdown.indexOf("## 分段 3"))
    expect(progress).toContain(
      "正文提取完成，准备整理 3 段（最多 3 段并行） · 模型：OpenAI / gpt-5.6-luna...",
    )
    expect(progress).toContain("正在整理 3/3 段...")
    expect(mocks.writeCaseFile).toHaveBeenCalledTimes(1)
  })

  it("uses smaller chunks for an 8K-output DeepSeek model", () => {
    const deepseekConfig = {
      ...llmConfig,
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-flash",
    } as LlmConfig
    const chunks = buildDocumentOrganizationChunks("正文".repeat(6_000), deepseekConfig)

    expect(chunks.length).toBeGreaterThan(1)
    expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThanOrEqual(5_324)
  })

  it("retries only the selected model after a transient failure", async () => {
    vi.useFakeTimers()
    try {
      const currentModelConfig = {
        ...llmConfig,
        apiKeys: {
          ...llmConfig.apiKeys,
          glm: "glm-key",
          deepseek: "deepseek-key",
        },
      } as LlmConfig
      mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
        callbacks.onError(new Error(
          "UPSTREAM_FAILURE: 无法连接到 LLM 服务，请检查网络后重试。",
        ))
      })

      const task = extractAndOrganizeDocument({
        currentCase,
        filePath: "/cases/demo/materials/contract.pdf",
        llmConfig: currentModelConfig,
        signal: new AbortController().signal,
        organizationFailurePolicy: "save-source-fallback",
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.streamChat).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      const result = await task

      expect(mocks.streamChat.mock.calls.map(([config]) => config.selectedProvider)).toEqual([
        "openai",
        "openai",
      ])
      expect(result).toEqual(expect.objectContaining({
        completionState: "source-fallback",
        fallbackReason: "OpenAI / gpt-5.6-luna：模型服务连接失败，自动重试后仍未恢复",
      }))
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not switch away from DeepSeek when it reaches its output limit", async () => {
    const fallbackConfig = {
      ...llmConfig,
      apiKeys: {
        ...llmConfig.apiKeys,
        deepseek: "deepseek-key",
        glm: "glm-key",
      },
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-flash",
      effortLevel: "max",
    } as LlmConfig
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "待整理正文".repeat(100),
      source: "ocr",
    })
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onToken("不完整输出")
      callbacks.onFinishReason?.("length")
      callbacks.onDone()
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/deepseek.pdf",
      llmConfig: fallbackConfig,
      signal: new AbortController().signal,
      organizationFailurePolicy: "save-source-fallback",
    })

    expect(mocks.streamChat.mock.calls.map(([config]) => config.selectedProvider)).toEqual(["deepseek"])
    expect(result).toEqual(expect.objectContaining({
      completionState: "source-fallback",
      fallbackReason: "DeepSeek / deepseek-v4-flash：模型整理正文时达到长度限制，当前输出可能不完整",
    }))
    expect(result.organizedMarkdown).toContain("待整理正文".repeat(100))
  })

  it("does not switch away from DeepSeek when its output fails the coverage check", async () => {
    const fallbackConfig = {
      ...llmConfig,
      apiKeys: {
        ...llmConfig.apiKeys,
        deepseek: "deepseek-key",
        glm: "glm-key",
      },
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-flash",
    } as LlmConfig
    const sourceText = "完整正文".repeat(120)
    mocks.readCaseDocumentText.mockResolvedValue({ text: sourceText, source: "ocr" })
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onToken("过短")
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/deepseek-short.pdf",
      llmConfig: fallbackConfig,
      signal: new AbortController().signal,
      organizationFailurePolicy: "save-source-fallback",
    })

    expect(mocks.streamChat.mock.calls.map(([config]) => config.selectedProvider)).toEqual([
      "deepseek",
      "deepseek",
    ])
    expect(String(mocks.streamChat.mock.calls[1]?.[1]?.at(-1)?.content)).toContain(
      "上次输出仅覆盖 0.4%",
    )
    expect(result).toEqual(expect.objectContaining({
      completionState: "source-fallback",
      fallbackReason: expect.stringContaining(
        "DeepSeek / deepseek-v4-flash：第 1/1 段模型整理结果未通过完整性检查",
      ),
    }))
    expect(result.fallbackReason).toContain("表格感知覆盖率 0.4%")
    expect(result.fallbackReason).toContain("已重试 1 次")
    expect(result.fallbackReason).toContain("整理结果 2 字 / 原文基准 480 字")
    expect(result.organizedMarkdown).toContain(sourceText)
  })

  it("does not silently fall back on a provider authentication failure", async () => {
    const fallbackConfig = {
      ...llmConfig,
      apiKeys: {
        ...llmConfig.apiKeys,
        glm: "glm-key",
        deepseek: "deepseek-key",
      },
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-flash",
    } as LlmConfig
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onError(new Error(
        'HTTP 401: Unauthorized — {"error":{"code":"401","message":"令牌已过期或验证不正确"}}',
      ))
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig: fallbackConfig,
      signal: new AbortController().signal,
      organizationFailurePolicy: "save-source-fallback",
    })

    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
    expect(mocks.streamChat.mock.calls.map(([config]) => config.selectedProvider)).toEqual(["deepseek"])
    expect(result).toEqual(expect.objectContaining({
      completionState: "source-fallback",
      fallbackReason: 'DeepSeek / deepseek-v4-flash：HTTP 401: Unauthorized — {"error":{"code":"401","message":"令牌已过期或验证不正确"}}',
    }))
    expect(result.organizedMarkdown).toContain("正文整理失败（DeepSeek / deepseek-v4-flash：HTTP 401")
    expect(result.organizedMarkdown).not.toContain("GLM / glm-5.1")
  })

  it("saves the complete source text when one organization chunk fails", async () => {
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

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/long.pdf",
      llmConfig,
      signal: new AbortController().signal,
      organizationFailurePolicy: "save-source-fallback",
    })

    expect(result).toEqual(expect.objectContaining({
      completionState: "source-fallback",
      failureStage: "llm",
      fallbackReason: "OpenAI / gpt-5.6-luna：chunk failed",
      usedSourceFallback: true,
    }))
    expect(result.organizedMarkdown).toContain("未完成智能整理")
    expect(result.organizedMarkdown).toContain("原文".repeat(13_000))
    expect(mocks.writeCaseFile).toHaveBeenCalledTimes(1)
    expect(mocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/organized-drafts/materials/long.pdf.json",
      expect.objectContaining({
        completionState: "source-fallback",
        failureStage: "llm",
        fallbackReason: "OpenAI / gpt-5.6-luna：chunk failed",
      }),
    )
  })

  it("keeps organization failures fatal unless source fallback is explicitly enabled", async () => {
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onError(new Error("non-retryable organizer failure"))
    })

    await expect(extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig,
      signal: new AbortController().signal,
    })).rejects.toThrow("OpenAI / gpt-5.6-luna：non-retryable organizer failure")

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
      organizationFailurePolicy: "save-source-fallback",
      onProgress: (message) => progress.push(message),
    })

    expect(result).toEqual(expect.objectContaining({
      completionState: "source-fallback",
      fallbackReason: expect.stringContaining(
        "OpenAI / gpt-5.6-luna：第 1/1 段模型整理结果未通过完整性检查",
      ),
      usedSourceFallback: true,
    }))
    expect(result.fallbackReason).toContain("表格感知覆盖率 0.6%")
    expect(result.fallbackReason).toContain("整理结果 2 字 / 原文基准 360 字")
    expect(result.organizedMarkdown).toContain("未完成智能整理")
    expect(result.organizedMarkdown).toContain(sourceText)
    expect(progress).toContain("模型整理结果不完整，正在保留完整提取正文...")
    expect(mocks.writeCaseFile).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/drafts/整理稿/materials/整理 - contract.pdf.md",
      expect.stringContaining(sourceText),
      false,
    )
    expect(mocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/organized-drafts/materials/contract.pdf.json",
      expect.objectContaining({
        completionState: "source-fallback",
        failureStage: "llm",
        usedSourceFallback: true,
      }),
    )
  })

  it("does not reuse a source-fallback draft and retries intelligent organization", async () => {
    mocks.fileExists.mockResolvedValue(true)
    mocks.readFile.mockResolvedValue("> ⚠️ **未完成智能整理**\n\n旧的完整原文")
    mocks.readJsonFile.mockResolvedValue({
      schemaVersion: 1,
      extractorVersion: "maotouying-organizer-2026-08-16-pdf-boundary-2",
      sourceRelativePath: "materials/contract.pdf",
      sourceFingerprint,
      usedSourceFallback: true,
      completionState: "source-fallback",
      failureStage: "llm",
      fallbackReason: "模型限流",
      createdAt: "2026-08-03T00:00:00.000Z",
    })
    const progress: string[] = []

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/contract.pdf",
      llmConfig,
      signal: new AbortController().signal,
      onProgress: (message) => progress.push(message),
    })

    expect(result.completionState).toBe("organized")
    expect(progress).toContain("已有未完成智能整理草稿，正在重新尝试整理...")
    expect(mocks.readCaseDocumentText).toHaveBeenCalledTimes(1)
    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
    expect(mocks.writeCaseFile).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/drafts/整理稿/materials/整理 - contract.pdf.md",
      expect.stringContaining("# 整理后正文"),
      true,
    )
  })

  it("retries an LLM 429 once, then saves a sanitized source fallback", async () => {
    vi.useFakeTimers()
    try {
      const rawError = "HTTP 429: Too Many Requests — {\"error\":{\"message\":\"Your account org-035f572e102948fbb647bcb5ab06ca2c <ak-fbqz7zmcdx6111d5rbpi> is suspended due to insufficient balance, please recharge your account\",\"type\":\"exceeded_current_quota_error\"}}"
      mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
        callbacks.onError(new Error(rawError))
      })

      const task = extractAndOrganizeDocument({
        currentCase,
        filePath: "/cases/demo/materials/contract.pdf",
        llmConfig,
        signal: new AbortController().signal,
        organizationFailurePolicy: "save-source-fallback",
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.streamChat).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      const result = await task

      expect(mocks.streamChat).toHaveBeenCalledTimes(2)
      expect(result).toEqual(expect.objectContaining({
        completionState: "source-fallback",
        failureStage: "llm",
        fallbackReason: "OpenAI / gpt-5.6-luna：模型服务返回额度或计费状态异常（HTTP 429）",
      }))
      expect(result.organizedMarkdown).not.toContain("org-035f")
      expect(result.organizedMarkdown).not.toContain("ak-fbqz")
      expect(mocks.writeJsonFile).toHaveBeenCalledWith(
        "/cases/demo/.zhenguo/organized-drafts/materials/contract.pdf.json",
        expect.objectContaining({
          fallbackReason: "OpenAI / gpt-5.6-luna：模型服务返回额度或计费状态异常（HTTP 429）",
        }),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("retries a streaming body decode failure once and saves a friendly source fallback", async () => {
    vi.useFakeTimers()
    try {
      mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
        callbacks.onError(new Error(
          "UPSTREAM_FAILURE: Failed to read streaming response: error decoding response body",
        ))
      })

      const task = extractAndOrganizeDocument({
        currentCase,
        filePath: "/cases/demo/materials/contract.pdf",
        llmConfig,
        signal: new AbortController().signal,
        organizationFailurePolicy: "save-source-fallback",
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.streamChat).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      const result = await task

      expect(mocks.streamChat).toHaveBeenCalledTimes(2)
      expect(result.fallbackReason).toBe(
        "OpenAI / gpt-5.6-luna：模型流式响应传输中断，自动重试后仍未恢复",
      )
      expect(result.organizedMarkdown).toContain("> ⚠️ **未完成智能整理**")
      expect(result.organizedMarkdown).not.toContain("error decoding response body")
    } finally {
      vi.useRealTimers()
    }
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

  it("retries one coverage failure with a strengthened completeness instruction", async () => {
    const sourceText = "完整问答正文".repeat(80)
    mocks.readCaseDocumentText.mockResolvedValue({ text: sourceText, source: "native" })
    let callCount = 0
    mocks.streamChat.mockImplementation(async (_config, messages, callbacks) => {
      callCount += 1
      if (callCount === 1) {
        callbacks.onToken("过短")
      } else {
        expect(String(messages.at(-1)?.content)).toContain("禁止概括、合并、省略")
        callbacks.onToken(sourceText)
      }
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/retry-coverage.pdf",
      llmConfig,
      signal: new AbortController().signal,
    })

    expect(callCount).toBe(2)
    expect(result.completionState).toBe("organized")
    expect(result.organizedMarkdown).toBe(sourceText)
  })

  it("deduplicates repeated HTML table cells before coverage comparison", async () => {
    const values = Array.from({ length: 24 }, (_, index) => `第${index + 1}项庭审记录内容`)
    const sourceText = `<table>${values.map((value) => (
      `<tr>${Array.from({ length: 5 }, () => `<td>${value}</td>`).join("")}</tr>`
    )).join("")}</table>`
    const organizedMarkdown = values.join("\n")
    mocks.readCaseDocumentText.mockResolvedValue({ text: sourceText, source: "ocr" })
    mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
      callbacks.onToken(organizedMarkdown)
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const result = await extractAndOrganizeDocument({
      currentCase,
      filePath: "/cases/demo/materials/html-table.pdf",
      llmConfig,
      signal: new AbortController().signal,
    })

    expect(result.organizedMarkdown).toBe(organizedMarkdown)
    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
  })

  it.each([5, 15])(
    "accepts Baidu-style Markdown tables with the same merged cell repeated across %i columns",
    async (columnCount) => {
      const rowValues = Array.from(
        { length: 18 },
        (_, index) => `第${index + 1}项企业登记信息金额${10_000 + index}元`,
      )
      const repeatedRow = (value: string) => (
        `| ${Array.from({ length: columnCount }, () => value).join(" | ")} |`
      )
      const sourceText = [
        repeatedRow("企业登记事项"),
        `| ${Array.from({ length: columnCount }, () => "---").join(" | ")} |`,
        ...rowValues.map(repeatedRow),
      ].join("\n")
      const organizedMarkdown = [
        "| 企业登记事项 |",
        "| --- |",
        ...rowValues.map((value) => `| ${value} |`),
      ].join("\n")

      mocks.readCaseDocumentText.mockResolvedValue({
        text: sourceText,
        source: "ocr",
      })
      mocks.streamChat.mockImplementation(async (_config, _messages, callbacks) => {
        callbacks.onToken(organizedMarkdown)
        callbacks.onFinishReason?.("stop")
        callbacks.onDone()
      })

      const result = await extractAndOrganizeDocument({
        currentCase,
        filePath: `/cases/demo/materials/baidu-${columnCount}-columns.pdf`,
        llmConfig,
        signal: new AbortController().signal,
        organizationFailurePolicy: "save-source-fallback",
      })

      expect(result).toEqual(expect.objectContaining({
        organizedMarkdown,
        completionState: "organized",
      }))
      expect(result.usedSourceFallback).toBeUndefined()
      expect(mocks.writeCaseFile).toHaveBeenCalledWith(
        "/cases/demo",
        `/cases/demo/drafts/整理稿/materials/整理 - baidu-${columnCount}-columns.pdf.md`,
        organizedMarkdown,
        false,
      )
    },
  )
})
