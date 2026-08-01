import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LlmConfig } from "@/stores/app-store"
import type { StreamCallbacks } from "@/lib/llm-client"
import { runConversation } from "@/lib/ai-tool-runner"
import { LlmContextBudgetExceededError } from "@/lib/llm-context-budget"
import { createAppError } from "@/lib/app-error"

const mocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
}))

vi.mock("@/lib/llm-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/llm-client")>("@/lib/llm-client")
  return {
    ...actual,
    streamChat: mocks.streamChat,
  }
})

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

describe("ai-tool-runner", () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    expect(toolChoices).toEqual([undefined, "none"])
    expect(result).toEqual({
      finishReason: "stop",
      autoContinued: true,
      incomplete: false,
    })
  })

  it("marks an answer incomplete when the single automatic continuation is also truncated", async () => {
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

    expect(mocks.streamChat).toHaveBeenCalledTimes(2)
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

  it("returns a DOOM_LOOP tool result on the third identical tool call", async () => {
    let round = 0
    const toolResults: string[] = []
    const executeToolCall = vi.fn(async () => "ok")

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round <= 3) {
          callbacks.onToolCalls?.([readCall(`call-${round}`)])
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
    expect(JSON.parse(toolResults[2])).toMatchObject({
      error: "DOOM_LOOP",
    })
  })

  it("does not automatically execute the same failed tool call twice", async () => {
    let round = 0
    const toolResults: string[] = []
    const toolErrors: string[] = []
    const executeToolCall = vi.fn(async () => {
      throw new Error("OCR timeout")
    })

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round <= 2) {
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

    expect(executeToolCall).toHaveBeenCalledTimes(1)
    expect(toolErrors).toEqual(["OCR timeout"])
    expect(JSON.parse(toolResults[0] ?? "{}")).toMatchObject({
      error: "REPEATED_TOOL_FAILURE",
    })
  })

  it("stops the conversation immediately when a tool hits the membership gate", async () => {
    mocks.streamChat.mockImplementationOnce(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToolCalls?.([readCall("membership-call")])
        callbacks.onDone()
      },
    )
    const onToolError = vi.fn()

    await expect(runConversation({
      config,
      messages: [{ role: "user", content: "读取文件" }],
      tools: [],
      executeToolCall: async () => {
        throw createAppError("MEMBERSHIP_REQUIRED", "当前账号尚未开通猫头鹰会员。")
      },
      onToolError,
    })).rejects.toMatchObject({ code: "MEMBERSHIP_REQUIRED" })

    expect(mocks.streamChat).toHaveBeenCalledOnce()
    expect(onToolError).not.toHaveBeenCalled()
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

  it("executes fifteen tool rounds and then forces a final no-tool answer", async () => {
    let round = 0
    const content: string[] = []
    const toolChoices: Array<unknown> = []
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks, options?: { toolChoice?: string }) => {
        toolChoices.push(options?.toolChoice)
        round += 1
        if (round <= 15) {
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

    expect(executeToolCall).toHaveBeenCalledTimes(15)
    expect(onToolCallLimitExceeded).toHaveBeenCalledTimes(1)
    expect(onToolCallLimitExceeded.mock.calls[0]?.[0]).toMatchObject({
      hardLimit: 15,
      reason: "hard_limit",
    })
    expect(toolChoices.at(-1)).toBe("none")
    expect(content.join("")).toBe("基于已读取材料给出结论。")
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
})
