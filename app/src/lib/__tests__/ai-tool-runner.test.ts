import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LlmConfig } from "@/stores/app-store"
import type { StreamCallbacks } from "@/lib/llm-client"
import { runConversation } from "@/lib/ai-tool-runner"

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
  maxContextSize: 100000,
  selectedProvider: "openai",
  selectedModel: "gpt-5.5",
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

  it("allows five more rounds when the model explicitly requests them", async () => {
    let round = 0
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        round += 1
        if (round <= 5) {
          callbacks.onToolCalls?.([readCall(`call-${round}`, `materials/${round}.md`)])
          callbacks.onDone()
          return
        }

        if (round === 6) {
          callbacks.onToken("[REQUEST_MORE_ROUNDS]\n")
          callbacks.onToolCalls?.([readCall("call-6", "materials/6.md")])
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

  it("forces a final no-tool answer when the model keeps calling tools after the limit", async () => {
    let round = 0
    const content: string[] = []
    const toolChoices: Array<unknown> = []
    const executeToolCall = vi.fn(async () => "ok")
    const onToolCallLimitExceeded = vi.fn()

    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks, options?: { toolChoice?: string }) => {
        toolChoices.push(options?.toolChoice)
        round += 1
        if (round <= 6) {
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

    expect(executeToolCall).toHaveBeenCalledTimes(5)
    expect(onToolCallLimitExceeded).toHaveBeenCalledTimes(1)
    expect(toolChoices.at(-1)).toBe("none")
    expect(content.join("")).toBe("基于已读取材料给出结论。")
  })
})
