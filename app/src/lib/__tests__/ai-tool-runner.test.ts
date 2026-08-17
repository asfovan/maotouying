import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LlmConfig } from "@/stores/app-store"
import type { StreamCallbacks, ToolCallRequest } from "@/lib/llm-client"
import {
  HARD_TOOL_ROUND_LIMIT,
  runConversation,
  TOOL_GLOBAL_CONCURRENCY,
} from "@/lib/ai-tool-runner"
import { LlmContextBudgetExceededError } from "@/lib/llm-context-budget"
import { createAppError } from "@/lib/app-error"
import { chatMessagesToLLM } from "@/stores/chat-store"
import { getEffectiveInputTokenBudget } from "@/lib/llm-context-budget"
import { createFullDocumentContinuationPolicy } from "@/lib/ai-tool-continuation-policy"

const mocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  compactConversationMessages: vi.fn(),
}))

vi.mock("@/lib/llm-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/llm-client")>("@/lib/llm-client")
  return {
    ...actual,
    streamChat: mocks.streamChat,
  }
})

vi.mock("@/lib/chat-context-compaction", () => ({
  compactConversationMessages: mocks.compactConversationMessages,
}))

const config = {
  apiKeys: {
    openai: "test",
    anthropic: "",
    glm: "",
    minimax: "",
    deepseek: "",
  },
  maxInputContextTokens: 100000,
  selectedProvider: "openai",
  selectedModel: "gpt-5.6-luna",
  thinkingLevel: "off",
  ocrApiUrl: "",
  ocrModel: "",
} as LlmConfig

function readCall(id: string, path = "materials/a.md") {
  return {
    id,
    type: "function" as const,
    function: {
      name: "read_file",
      arguments: JSON.stringify({ path, offset: 0, limit: 100 }),
    },
  }
}

function batchCall(id: string, args: Record<string, unknown>) {
  return {
    id,
    type: "function" as const,
    function: {
      name: "run_batch_analysis",
      arguments: JSON.stringify(args),
    },
  }
}

describe("ai-tool-runner", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.compactConversationMessages.mockImplementation(async ({ messages }) => messages.slice(-2))
  })

  it("compacts once and retries the same round after a context budget error", async () => {
    let request = 0
    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        request += 1
        if (request === 1) {
          callbacks.onError(new LlmContextBudgetExceededError(40_000, 30_000))
        } else {
          callbacks.onToken("done")
        }
        callbacks.onDone()
      },
    )

    await expect(runConversation({
      config,
      messages: [{ role: "user", content: "long task" }],
      tools: [],
      executeToolCall: vi.fn(),
    })).resolves.toMatchObject({ finishReason: "stop" })
    expect(mocks.compactConversationMessages).toHaveBeenCalledOnce()
    expect(mocks.streamChat).toHaveBeenCalledTimes(2)
  })

  it("does not compact the same round twice", async () => {
    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onError(new LlmContextBudgetExceededError(40_000, 30_000))
        callbacks.onDone()
      },
    )

    await expect(runConversation({
      config,
      messages: [{ role: "user", content: "long task" }],
      tools: [],
      executeToolCall: vi.fn(),
    })).rejects.toBeInstanceOf(LlmContextBudgetExceededError)
    expect(mocks.compactConversationMessages).toHaveBeenCalledOnce()
    expect(mocks.streamChat).toHaveBeenCalledTimes(2)
  })

  it("forces the configured tool choice only on the first round", async () => {
    let round = 0
    const toolChoices: Array<unknown> = []

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks, options?: { toolChoice?: string }) => {
        toolChoices.push(options?.toolChoice)
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([readCall("forced-call")])
        } else {
          callbacks.onToken("done")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "直接处理文件" }],
      tools: [],
      initialToolChoice: "required",
      executeToolCall: vi.fn(async () => "ok"),
    })

    expect(toolChoices).toEqual(["required", undefined])
  })

  it("automatically continues one truncated final answer and reports completion metadata", async () => {
    let request = 0
    const content: string[] = []
    const toolChoices: Array<unknown> = []

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks, options?: { toolChoice?: string }) => {
        request += 1
        toolChoices.push(options?.toolChoice)
        callbacks.onToken(request === 1 ? "前半段" : "后半段")
        callbacks.onFinishReason?.(request === 1 ? "length" : "stop")
        callbacks.onDone()
      },
    )

    const result = await runConversation({
      config,
      messages: [{ role: "user", content: "生成长回答" }],
      tools: [],
      executeToolCall: vi.fn(async () => ""),
      onAssistantContent: (token) => content.push(token),
    })

    expect(content.join("")).toBe("前半段后半段")
    expect(toolChoices).toEqual([undefined, undefined])
    expect(result).toEqual({
      finishReason: "stop",
      autoContinued: true,
      incomplete: false,
    })
  })

  it("marks an answer incomplete after two automatic continuations are also truncated", async () => {
    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToken("partial")
        callbacks.onFinishReason?.("length")
        callbacks.onDone()
      },
    )

    const result = await runConversation({
      config,
      messages: [{ role: "user", content: "生成超长回答" }],
      tools: [],
      executeToolCall: vi.fn(async () => ""),
    })

    expect(mocks.streamChat).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({ autoContinued: true, incomplete: true })
  })

  it("keeps the partial answer available when continuation context no longer fits", async () => {
    let request = 0
    const content: string[] = []
    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        request += 1
        if (request === 1) {
          callbacks.onToken("已生成的前半段")
          callbacks.onFinishReason?.("length")
        } else {
          callbacks.onError(new LlmContextBudgetExceededError(40_000, 30_000))
        }
        callbacks.onDone()
      },
    )

    const result = await runConversation({
      config,
      messages: [{ role: "user", content: "生成超长回答" }],
      tools: [],
      executeToolCall: vi.fn(async () => ""),
      onAssistantContent: (token) => content.push(token),
    })

    expect(content.join("")).toBe("已生成的前半段")
    expect(result).toEqual({
      finishReason: "length",
      autoContinued: true,
      incomplete: true,
    })
  })

  it("returns a DOOM_LOOP tool result on the third identical call in one parallel round", async () => {
    const toolResults: string[] = []
    const executeToolCall = vi.fn(async () => "ok")

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        if (executeToolCall.mock.calls.length === 0) {
          callbacks.onToolCalls?.([
            readCall("call-1"),
            readCall("call-2"),
            readCall("call-3"),
          ])
          callbacks.onDone()
          return
        }

        callbacks.onToken("done")
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "读取文件" }],
      tools: [],
      executeToolCall,
      onToolResult: (_call, result) => {
        toolResults.push(result)
      },
    })

    expect(executeToolCall).toHaveBeenCalledTimes(2)
    const doomResult = toolResults.find((result) => result.includes("DOOM_LOOP"))
    expect(JSON.parse(doomResult ?? "{}")).toMatchObject({
      error: "DOOM_LOOP",
    })
  })

  it("blocks a call the model repeats once per round, not just within a round", async () => {
    // The real runaway shape: one identical read every round, forever.
    const toolResults: string[] = []
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToolCalls?.([readCall(`call-${executeToolCall.mock.calls.length}`)])
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "总结整个文档" }],
      tools: [],
      executeToolCall,
      onToolResult: (_call, result) => {
        toolResults.push(result)
      },
      onToolCallLimitExceeded,
    })

    expect(toolResults.some((result) => result.includes("DOOM_LOOP"))).toBe(true)
    // It must stop early rather than grinding to the runaway backstop.
    expect(executeToolCall.mock.calls.length).toBeLessThan(10)
    // And once every call in a round is blocked, the loop wraps up instead of
    // spinning through rounds that can no longer do anything.
    expect(toolResults.filter((result) => result.includes("DOOM_LOOP")).length).toBeLessThan(4)
    expect(onToolCallLimitExceeded).not.toHaveBeenCalled()
  })

  it("forgives a call that comes back only after a gap", async () => {
    const toolResults: string[] = []
    const executeToolCall = vi.fn(async () => "ok")
    let round = 0

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round > 6) {
          callbacks.onToken("done")
          callbacks.onDone()
          return
        }
        // Same path on odd rounds, a different one in between.
        const path = round % 2 === 1 ? "materials/a.md" : `materials/other-${round}.md`
        callbacks.onToolCalls?.([readCall(`call-${round}`, path)])
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "交替读取" }],
      tools: [],
      executeToolCall,
      onToolResult: (_call, result) => {
        toolResults.push(result)
      },
    })

    expect(toolResults.some((result) => result.includes("DOOM_LOOP"))).toBe(false)
    expect(executeToolCall).toHaveBeenCalledTimes(6)
  })

  it("finalizes a full-document request immediately after preprocessing is required", async () => {
    let round = 0
    const executeToolCall = vi.fn(async (_call: ToolCallRequest) => ({
      content: JSON.stringify({ taskId: "batch-1", status: "partial" }),
      outcome: {
        status: "partial" as const,
        recoveryAction: "preprocess_then_resume" as const,
        failureKind: "ocr_incomplete" as const,
        scope: "file" as const,
        taskId: "batch-1",
        path: "/cases/demo/materials/large.pdf",
        totalPages: 809,
        completedPages: 1,
        coveredPageRanges: [{ startPage: 11, endPage: 11 }],
        missingPages: [1, 2, 3],
      },
    }))

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([batchCall("batch-call", {
            scope: "file",
            path: "/cases/demo/materials/large.pdf",
            instruction: "完整总结",
          })])
        } else {
          callbacks.onToken("全文分析未完成，请先补齐 OCR。")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "看一看所有内容" }],
      tools: [],
      executeToolCall,
      continuationPolicy: createFullDocumentContinuationPolicy("/cases/demo"),
    })

    expect(executeToolCall).toHaveBeenCalledOnce()
    expect(mocks.streamChat).toHaveBeenCalledTimes(2)
  })

  it("blocks read_file after a resumable full-document partial instead of executing the fallback", async () => {
    let round = 0
    const toolResults: string[] = []
    const executeToolCall = vi.fn(async (call: ToolCallRequest) => {
      if (call.function.name !== "run_batch_analysis") return "unexpected"
      return {
        content: JSON.stringify({ taskId: "batch-2", status: "partial" }),
        outcome: {
          status: "partial" as const,
          recoveryAction: "resume" as const,
          failureKind: "analysis_incomplete" as const,
          scope: "file" as const,
          taskId: "batch-2",
          path: "/cases/demo/materials/large.pdf",
        },
      }
    })

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([batchCall("batch-call", {
            scope: "file",
            path: "/cases/demo/materials/large.pdf",
            instruction: "完整总结",
          })])
        } else if (round === 2) {
          callbacks.onToolCalls?.([readCall("fallback-read", "/cases/demo/materials/large.pdf")])
        } else {
          callbacks.onToken("任务未完成。")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "过一遍这个案卷" }],
      tools: [],
      executeToolCall,
      continuationPolicy: createFullDocumentContinuationPolicy("/cases/demo"),
      onToolResult: (_call, result) => toolResults.push(result),
    })

    expect(executeToolCall).toHaveBeenCalledOnce()
    expect(toolResults.some((result) => result.includes("FULL_DOCUMENT_FALLBACK_FORBIDDEN"))).toBe(true)
    expect(mocks.streamChat).toHaveBeenCalledTimes(3)
  })

  it("allows only one same-task resume before finalizing another partial", async () => {
    let round = 0
    const executeToolCall = vi.fn(async (_call: ToolCallRequest) => ({
      content: JSON.stringify({ taskId: "batch-resume", status: "partial" }),
      outcome: {
        status: "partial" as const,
        recoveryAction: "resume" as const,
        failureKind: "analysis_incomplete" as const,
        scope: "file" as const,
        taskId: "batch-resume",
        path: "/cases/demo/materials/large.pdf",
      },
    }))

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([batchCall("batch-start", {
            scope: "file",
            path: "/cases/demo/materials/large.pdf",
            instruction: "完整总结",
          })])
        } else if (round === 2) {
          callbacks.onToolCalls?.([batchCall("batch-resume", {
            resume_task_id: "batch-resume",
          })])
        } else {
          callbacks.onToken("任务仍未完成，已保留原任务。")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "总结全部内容" }],
      tools: [],
      executeToolCall,
      continuationPolicy: createFullDocumentContinuationPolicy("/cases/demo"),
    })

    expect(executeToolCall).toHaveBeenCalledTimes(2)
    expect(JSON.parse(executeToolCall.mock.calls[1]![0].function.arguments)).toEqual({
      resume_task_id: "batch-resume",
    })
    expect(mocks.streamChat).toHaveBeenCalledTimes(3)
  })

  it("blocks a new full-document task after a resumable partial", async () => {
    let round = 0
    const toolResults: string[] = []
    const executeToolCall = vi.fn(async () => ({
      content: JSON.stringify({ taskId: "batch-original", status: "partial" }),
      outcome: {
        status: "partial" as const,
        recoveryAction: "resume" as const,
        failureKind: "analysis_incomplete" as const,
        scope: "file" as const,
        taskId: "batch-original",
        path: "/cases/demo/materials/large.pdf",
      },
    }))

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([batchCall("batch-start", {
            scope: "file",
            path: "/cases/demo/materials/large.pdf",
            instruction: "完整总结",
          })])
        } else if (round === 2) {
          callbacks.onToolCalls?.([batchCall("batch-new", {
            scope: "file",
            path: "/cases/demo/materials/large.pdf",
            instruction: "重新完整总结",
          })])
        } else {
          callbacks.onToken("请恢复原任务。")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "过一遍案卷" }],
      tools: [],
      executeToolCall,
      continuationPolicy: createFullDocumentContinuationPolicy("/cases/demo"),
      onToolResult: (_call, result) => toolResults.push(result),
    })

    expect(executeToolCall).toHaveBeenCalledOnce()
    expect(toolResults.some((result) => result.includes("FULL_DOCUMENT_FALLBACK_FORBIDDEN"))).toBe(true)
    expect(mocks.streamChat).toHaveBeenCalledTimes(3)
  })

  it("leaves ordinary page questions alone when no full-document task ran", async () => {
    // The guard can block work, so it needs a negative case: without a prior
    // full-document partial it must be entirely transparent.
    let round = 0
    const executeToolCall = vi.fn(async () => "第 89 页正文")

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([{
            id: "page-89",
            type: "function" as const,
            function: {
              name: "read_file",
              arguments: JSON.stringify({
                path: "/cases/demo/materials/large.pdf",
                start_page: 89,
                end_page: 89,
              }),
            },
          }])
        } else {
          callbacks.onToken("第 89 页写的是……")
        }
        callbacks.onDone()
      },
    )

    const toolResults: string[] = []
    await runConversation({
      config,
      messages: [{ role: "user", content: "第89页说了些啥" }],
      tools: [],
      executeToolCall,
      continuationPolicy: createFullDocumentContinuationPolicy("/cases/demo"),
      onToolResult: (_call, result) => toolResults.push(result),
    })

    expect(executeToolCall).toHaveBeenCalledOnce()
    expect(toolResults.some((result) => result.includes("FULL_DOCUMENT_FALLBACK_FORBIDDEN"))).toBe(false)
  })

  it("does not restrict a file whose full-document task completed", async () => {
    let round = 0
    const executeToolCall = vi.fn(async (call: ToolCallRequest) => {
      if (call.function.name === "run_batch_analysis") {
        return {
          content: JSON.stringify({ taskId: "batch-ok", status: "completed" }),
          outcome: {
            status: "completed" as const,
            recoveryAction: "none" as const,
            scope: "file" as const,
            taskId: "batch-ok",
            path: "/cases/demo/materials/large.pdf",
          },
        }
      }
      return "补充页正文"
    })

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([batchCall("batch-done", {
            scope: "file",
            path: "/cases/demo/materials/large.pdf",
            instruction: "完整总结",
          })])
        } else if (round === 2) {
          callbacks.onToolCalls?.([{
            id: "recheck",
            type: "function" as const,
            function: {
              name: "read_file",
              arguments: JSON.stringify({
                path: "/cases/demo/materials/large.pdf",
                start_page: 89,
                end_page: 89,
              }),
            },
          }])
        } else {
          callbacks.onToken("已完成。")
        }
        callbacks.onDone()
      },
    )

    const toolResults: string[] = []
    await runConversation({
      config,
      messages: [{ role: "user", content: "总结全文，再确认第 89 页" }],
      tools: [],
      executeToolCall,
      continuationPolicy: createFullDocumentContinuationPolicy("/cases/demo"),
      onToolResult: (_call, result) => toolResults.push(result),
    })

    // A completed full-document task is not a reason to refuse later reads.
    expect(executeToolCall).toHaveBeenCalledTimes(2)
    expect(toolResults.some((result) => result.includes("FULL_DOCUMENT_FALLBACK_FORBIDDEN"))).toBe(false)
  })

  it("also halts unrelated tools after a resumable partial, per the finalize rule", async () => {
    // Documents a deliberate consequence of §5.3 rule 2 ("only the same-taskId
    // resume may follow"): a compound request loses its unrelated half. Pinned
    // so that narrowing the block later is a visible decision, not a drift.
    let round = 0
    const toolResults: string[] = []
    const executeToolCall = vi.fn(async (call: ToolCallRequest) => {
      if (call.function.name !== "run_batch_analysis") return "目录列表"
      return {
        content: JSON.stringify({ taskId: "batch-x", status: "partial" }),
        outcome: {
          status: "partial" as const,
          recoveryAction: "resume" as const,
          failureKind: "analysis_incomplete" as const,
          scope: "file" as const,
          taskId: "batch-x",
          path: "/cases/demo/materials/large.pdf",
        },
      }
    })

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([batchCall("batch-start", {
            scope: "file",
            path: "/cases/demo/materials/large.pdf",
            instruction: "完整总结",
          })])
        } else if (round === 2) {
          callbacks.onToolCalls?.([{
            id: "list-other",
            type: "function" as const,
            function: {
              name: "list_directory",
              arguments: JSON.stringify({ path: "/cases/demo/materials" }),
            },
          }])
        } else {
          callbacks.onToken("已收尾。")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "总结这份卷宗，顺便看看 materials 里还有什么" }],
      tools: [],
      executeToolCall,
      continuationPolicy: createFullDocumentContinuationPolicy("/cases/demo"),
      onToolResult: (_call, result) => toolResults.push(result),
    })

    expect(executeToolCall).toHaveBeenCalledOnce()
    expect(toolResults.some((result) => result.includes("FULL_DOCUMENT_FALLBACK_FORBIDDEN"))).toBe(true)
  })

  it("allows one retry before blocking the same failed tool call", async () => {
    let round = 0
    const toolResults: string[] = []
    const toolErrors: string[] = []
    const executeToolCall = vi.fn(async () => {
      throw new Error("OCR timeout")
    })

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round <= 3) {
          callbacks.onToolCalls?.([readCall(`call-${round}`, "materials/large.pdf")])
          callbacks.onDone()
          return
        }
        callbacks.onToken("已说明 OCR 超时，未继续重复读取。")
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "读取大 PDF" }],
      tools: [],
      executeToolCall,
      onToolResult: (_call, result) => toolResults.push(result),
      onToolError: (_call, error) => toolErrors.push(error),
    })

    expect(executeToolCall).toHaveBeenCalledTimes(2)
    expect(toolErrors).toEqual(["OCR timeout", "OCR timeout"])
    expect(JSON.parse(toolResults[0] ?? "{}")).toMatchObject({
      error: "REPEATED_TOOL_FAILURE",
    })
  })

  it("stops the conversation immediately when a tool loses login authorization", async () => {
    mocks.streamChat.mockImplementationOnce(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToolCalls?.([readCall("login-call")])
        callbacks.onDone()
      },
    )
    const onToolError = vi.fn()

    await expect(runConversation({
      config,
      messages: [{ role: "user", content: "读取文件" }],
      tools: [],
      executeToolCall: async () => {
        throw createAppError("LOGIN_REQUIRED", "登录状态已失效。", { title: "需要登录" })
      },
      onToolError,
    })).rejects.toMatchObject({ code: "LOGIN_REQUIRED" })

    expect(mocks.streamChat).toHaveBeenCalledOnce()
    expect(onToolError).not.toHaveBeenCalled()
  })

  it("keeps the conversation alive when a tool hits a file permission error", async () => {
    mocks.streamChat.mockImplementationOnce(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToolCalls?.([readCall("fs-denied-call")])
        callbacks.onDone()
      },
    )
    mocks.streamChat.mockImplementationOnce(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToken("换一个文件试试")
        callbacks.onDone()
      },
    )
    const onToolError = vi.fn()

    // 操作系统文件权限和授权失败共用不了同一条通路：前者必须作为可恢复的工具
    // 错误回传给模型，否则读不到一个文件就会打断整轮对话。
    await expect(runConversation({
      config,
      messages: [{ role: "user", content: "读取文件" }],
      tools: [],
      executeToolCall: async () => {
        throw createAppError("PERMISSION_DENIED", "没有读取该文件的权限。")
      },
      onToolError,
    })).resolves.not.toThrow()

    expect(onToolError).toHaveBeenCalledOnce()
    expect(mocks.streamChat).toHaveBeenCalledTimes(2)
  })

  it("limits concurrent calls with the same tool name to four", async () => {
    let round = 0
    let active = 0
    let maxActive = 0
    const calls = Array.from({ length: 12 }, (_, index) =>
      readCall(`call-${index}`, `materials/${index}.md`),
    )

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.(calls)
          callbacks.onDone()
          return
        }

        callbacks.onToken("done")
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "批量读取" }],
      tools: [],
      executeToolCall: async () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        return "ok"
      },
    })

    expect(maxActive).toBeLessThanOrEqual(4)
  })

  it("limits total concurrent calls across tool names to six", async () => {
    let round = 0
    let active = 0
    let maxActive = 0
    const calls = Array.from({ length: 12 }, (_, index) => ({
      ...readCall(`global-call-${index}`, `materials/${index}.md`),
      function: {
        name: `tool_${index % 12}`,
        arguments: JSON.stringify({ index }),
      },
    }))

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) callbacks.onToolCalls?.(calls)
        else callbacks.onToken("done")
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "并行处理" }],
      tools: [],
      executeToolCall: async () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        return "ok"
      },
    })

    expect(maxActive).toBeLessThanOrEqual(TOOL_GLOBAL_CONCURRENCY)
    expect(maxActive).toBeGreaterThan(4)
  })

  it("releases tool permits when the executing callback throws", async () => {
    const calls = Array.from({ length: 5 }, (_, index) =>
      readCall(`callback-call-${index}`, `materials/${index}.md`),
    )
    mocks.streamChat.mockImplementationOnce(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToolCalls?.(calls)
        callbacks.onDone()
      },
    )
    const executeToolCall = vi.fn(async () => "ok")

    await expect(runConversation({
      config,
      messages: [{ role: "user", content: "批量读取" }],
      tools: [],
      executeToolCall,
      onToolExecuting: (_call, _round, index) => {
        if (index <= 4) throw new Error("UI callback failed")
      },
    })).resolves.toMatchObject({ finishReason: "stop" })

    await vi.waitFor(() => {
      expect(executeToolCall).toHaveBeenCalledOnce()
    })
  })

  it("continues automatically after the five-round soft boundary", async () => {
    let round = 0
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round <= 6) {
          callbacks.onToolCalls?.([readCall(`call-${round}`, `materials/${round}.md`)])
          callbacks.onDone()
          return
        }

        callbacks.onToken("done")
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "继续处理长文档" }],
      tools: [],
      executeToolCall,
      onToolCallLimitExceeded,
    })

    expect(executeToolCall).toHaveBeenCalledTimes(6)
    expect(onToolCallLimitExceeded).not.toHaveBeenCalled()
  })

  it("uses the thirty-round safety limit for small tool results", async () => {
    let round = 0
    const content: string[] = []
    const toolChoices: Array<unknown> = []
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks, options?: { toolChoice?: string }) => {
        toolChoices.push(options?.toolChoice)
        round += 1
        if (round <= HARD_TOOL_ROUND_LIMIT) {
          callbacks.onToolCalls?.([readCall(`call-${round}`, `materials/${round}.md`)])
          callbacks.onDone()
          return
        }

        callbacks.onToken("基于已读取材料给出结论。")
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "处理多个文件" }],
      tools: [],
      executeToolCall,
      onAssistantContent: (token) => {
        content.push(token)
      },
      onToolCallLimitExceeded,
    })

    expect(executeToolCall).toHaveBeenCalledTimes(HARD_TOOL_ROUND_LIMIT)
    expect(onToolCallLimitExceeded).toHaveBeenCalledTimes(1)
    expect(onToolCallLimitExceeded.mock.calls[0]?.[0]).toMatchObject({
      hardLimit: HARD_TOOL_ROUND_LIMIT,
      reason: "hard_limit",
    })
    expect(toolChoices.at(-1)).toBeUndefined()
    expect(content.join("")).toBe("基于已读取材料给出结论。")
  })

  it("keeps gathering while the context window is still mostly empty", async () => {
    // Each result is small enough that 30 rounds stay far under the window, but
    // their sum across rounds is not — summing was stopping the loop early.
    let request = 0
    const executeToolCall = vi.fn(async () => "案".repeat(1_000))
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        request += 1
        if (request <= HARD_TOOL_ROUND_LIMIT) {
          callbacks.onToolCalls?.([readCall(`small-${request}`, `materials/${request}.md`)])
        } else {
          callbacks.onToken("final")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "逐个读取材料" }],
      tools: [],
      executeToolCall,
      onToolCallLimitExceeded,
    })

    expect(executeToolCall).toHaveBeenCalledTimes(HARD_TOOL_ROUND_LIMIT)
  })

  it("reports the round it actually stopped at, so the notice cannot overstate it", async () => {
    let request = 0
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        request += 1
        if (request <= HARD_TOOL_ROUND_LIMIT) {
          callbacks.onToolCalls?.([readCall(`call-${request}`, `materials/${request}.md`)])
        } else {
          callbacks.onToken("final")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "逐个读取材料" }],
      tools: [],
      executeToolCall,
      onToolCallLimitExceeded,
    })

    const reported = onToolCallLimitExceeded.mock.calls[0]![0] as { round: number }
    expect(reported.round).toBe(executeToolCall.mock.calls.length)
  })

  it("compacts a crowded window and keeps gathering instead of giving up", async () => {
    let request = 0
    let messagesAfterCompaction: Array<{ role: string; content: string; tool_calls?: ToolCallRequest[] }> = []
    const executeToolCall = vi.fn(async () => "ok")
    const onContextCompacted = vi.fn()
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (
        _config: unknown,
        messages: Array<{ role: string; content: string; tool_calls?: ToolCallRequest[] }>,
        callbacks: StreamCallbacks,
      ) => {
        request += 1
        if (request === 3) messagesAfterCompaction = messages
        if (request <= 5) {
          callbacks.onToolCalls?.([readCall(`call-${request}`, `materials/${request}.md`)])
        } else {
          callbacks.onToken("final")
        }
        callbacks.onDone()
      },
    )

    const result = await runConversation({
      config,
      messages: [{ role: "user", content: "案".repeat(80_000) }],
      tools: [],
      executeToolCall,
      onContextCompacted,
      onToolCallLimitExceeded,
    })

    expect(onContextCompacted).toHaveBeenCalled()
    // It ran to its own natural end rather than being cut short.
    expect(executeToolCall).toHaveBeenCalledTimes(5)
    expect(result.finishReason).toBe("stop")
    expect(onToolCallLimitExceeded).not.toHaveBeenCalled()
    const secondAssistant = messagesAfterCompaction.find((message) => (
      message.role === "assistant" && message.tool_calls?.[0]?.id === "call-2"
    ))
    expect(secondAssistant?.content).toBe("")
  })

  it("stops when compaction cannot free anything, rather than looping forever", async () => {
    mocks.compactConversationMessages.mockImplementation(async ({ messages }) => messages)
    let request = 0
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        request += 1
        if (request <= HARD_TOOL_ROUND_LIMIT) {
          callbacks.onToolCalls?.([readCall(`call-${request}`, `materials/${request}.md`)])
        } else {
          callbacks.onToken("final")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "案".repeat(80_000) }],
      tools: [],
      executeToolCall,
      onToolCallLimitExceeded,
    })

    expect(executeToolCall.mock.calls.length).toBeLessThan(HARD_TOOL_ROUND_LIMIT)
    expect(onToolCallLimitExceeded).toHaveBeenCalledOnce()
  })

  it("compacts large tool results before the next round", async () => {
    let round = 0
    let nextRoundToolContent = ""

    mocks.streamChat.mockImplementation(
      async (_config: unknown, messages: Array<{ role: string; content: string }>, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([readCall("large-call", "materials/large.md")])
          callbacks.onDone()
          return
        }

        nextRoundToolContent = [...messages].reverse().find((message) => message.role === "tool")?.content ?? ""
        callbacks.onToken("done")
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "读取大文件" }],
      tools: [],
      executeToolCall: async () => "案情".repeat(100_000),
    })

    expect(nextRoundToolContent.length).toBeLessThan(100_000)
    expect(nextRoundToolContent).toContain('"truncated": true')
  })

  it("budgets active and rebuilt tool results byte-for-byte identically", async () => {
    const results = ["甲方".repeat(40_000), "乙方".repeat(40_000)]
    let activeToolMessages: Array<{ role: string; content: string; tool_call_id?: string }> = []
    let round = 0
    mocks.streamChat.mockImplementation(
      async (_config: unknown, messages: typeof activeToolMessages, callbacks: StreamCallbacks) => {
        round += 1
        if (round === 1) {
          callbacks.onToolCalls?.([
            readCall("same-1", "materials/1.md"),
            readCall("same-2", "materials/2.md"),
          ])
        } else {
          activeToolMessages = messages.filter((message) => message.role === "tool")
          callbacks.onToken("done")
        }
        callbacks.onDone()
      },
    )

    await runConversation({
      config,
      messages: [{ role: "user", content: "读取两份材料" }],
      tools: [],
      executeToolCall: async (call) => results[call.id === "same-1" ? 0 : 1]!,
    })

    const rebuilt = chatMessagesToLLM([
      {
        id: "assistant-1",
        role: "assistant",
        content: "",
        timestamp: 1,
        conversationId: "conv",
        toolCalls: [
          {
            id: "same-1",
            name: "read_file",
            arguments: { path: "materials/1.md", offset: 0, limit: 100 },
            result: results[0],
            startedAt: 1,
            endedAt: 2,
          },
          {
            id: "same-2",
            name: "read_file",
            arguments: { path: "materials/2.md", offset: 0, limit: 100 },
            result: results[1],
            startedAt: 1,
            endedAt: 2,
          },
        ],
      },
    ], getEffectiveInputTokenBudget(config)).filter((message) => message.role === "tool")

    expect(activeToolMessages).toEqual(rebuilt)
  })
})
