import { describe, expect, it } from "vitest"
import { getProviderConfig, parseToolCallsFromResponse, type ToolDefinition } from "@/lib/llm-providers"

const makeConfig = () => ({
  provider: "minimax" as const,
  apiKey: "test-key",
  model: "MiniMax-M2.7",
  customEndpoint: "",
  maxContextSize: 204800,
  zhenguoClaudeApiKey: "",
  zhenguoOpenaiApiKey: "",
  zhenguoChannel: "claude" as const,
  zhenguoModel: "claude-opus-4-7",
  zhenguoReasoningEffort: "high" as const,
  ocrEngine: "disabled" as const,
  ocrApiUrl: "https://api.z.ai/api/paas/v4/layout_parsing",
  ocrApiKey: "",
  ocrModel: "glm-ocr",
})

const testTool: ToolDefinition = {
  type: "function",
  function: {
    name: "read_file",
    description: "read a file",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
      },
      required: ["path"],
    },
  },
}

describe("MiniMax provider", () => {
  it("uses the correct base URL", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.url).toBe("https://api.minimax.io/v1/chat/completions")
  })

  it("includes tools and tool_choice in the request body", () => {
    const cfg = getProviderConfig(makeConfig())
    const body = cfg.buildBody(
      [{ role: "user", content: "read @contract.pdf" }],
      { tools: [testTool], toolChoice: "required" },
    ) as Record<string, unknown>

    expect(body.tools).toEqual([testTool])
    expect(body.tool_choice).toBe("required")
    expect(body.temperature).toBe(1)
  })

  it("parses content deltas", () => {
    const cfg = getProviderConfig(makeConfig())
    const event = cfg.parseStream(`data: {"choices":[{"delta":{"content":"hello"}}]}`)

    expect(event).toEqual({ type: "content", delta: "hello" })
  })

  it("parses tool call deltas", () => {
    const cfg = getProviderConfig(makeConfig())
    const event = cfg.parseStream(
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc","type":"function","function":{"name":"read_file","arguments":"{\\"path\\""}}]}}]}`,
    )

    expect(event).toEqual({
      type: "tool_call",
      index: 0,
      id: "call_abc",
      name: "read_file",
      argumentsDelta: "{\"path\"",
    })
  })

  it("parses tool calls from a non-stream response", () => {
    expect(
      parseToolCallsFromResponse({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: "call_123",
                  type: "function",
                  function: {
                    name: "search_in_directory",
                    arguments: "{\"path\":\"/case/materials\",\"query\":\"张三\"}",
                  },
                },
              ],
            },
          },
        ],
      }),
    ).toEqual([
      {
        id: "call_123",
        type: "function",
        function: {
          name: "search_in_directory",
          arguments: "{\"path\":\"/case/materials\",\"query\":\"张三\"}",
        },
      },
    ])
  })
})
