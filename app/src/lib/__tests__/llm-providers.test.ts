import { describe, expect, it } from "vitest"
import { getProviderConfig, parseToolCallsFromResponse, type ToolDefinition } from "@/lib/llm-providers"
import { DEFAULT_LLM_CONFIG } from "@/stores/app-store"

const makeConfig = () => ({
  ...DEFAULT_LLM_CONFIG,
  apiKey: "test-key",
  selectedProvider: "minimax" as const,
  selectedModel: "MiniMax-M2.7",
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

describe("unified Anthropic-compatible provider", () => {
  it("uses the unified messages URL and headers", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.url).toBe("https://api.zhenguo.ai/v1/messages")
    expect(cfg.headers).toEqual({
      "Content-Type": "application/json",
      "x-api-key": "test-key",
      "anthropic-version": "2023-06-01",
    })
  })

  it("includes Anthropic-format tools and tool_choice in the request body", () => {
    const cfg = getProviderConfig(makeConfig())
    const body = cfg.buildBody(
      [{ role: "user", content: "read @contract.pdf" }],
      { tools: [testTool], toolChoice: "required" },
    ) as Record<string, unknown>

    expect(body.model).toBe("MiniMax-M2.7")
    expect(body.tools).toEqual([
      {
        name: "read_file",
        description: "read a file",
        input_schema: testTool.function.parameters,
      },
    ])
    expect(body.tool_choice).toEqual({ type: "any" })
  })

  it("parses content deltas", () => {
    const cfg = getProviderConfig(makeConfig())
    const event = cfg.parseStream(
      `data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hello"}}`,
    )

    expect(event).toEqual({ type: "content", delta: "hello" })
  })

  it("parses tool call deltas", () => {
    const cfg = getProviderConfig(makeConfig())
    const event = cfg.parseStream(
      `data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_abc","name":"read_file"}}`,
    )

    expect(event).toEqual({
      type: "tool_call",
      index: 0,
      id: "call_abc",
      name: "read_file",
      argumentsDelta: "",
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
