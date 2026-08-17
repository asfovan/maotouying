import { afterEach, describe, expect, it } from "vitest"
import {
  getProviderConfig,
  parseToolCallsFromResponse,
  providerSupportsWebSearch,
  type ToolDefinition,
} from "@/lib/llm-providers"
import { DEFAULT_LLM_CONFIG } from "@/stores/app-store"
import {
  applyRemoteModelCatalog,
  resetModelCatalogToBuiltin,
} from "@/lib/zhenguo-models"

const makeConfig = () => ({
  ...DEFAULT_LLM_CONFIG,
  apiKeys: {
    ...DEFAULT_LLM_CONFIG.apiKeys,
    minimax: "test-key",
  },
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

describe("OpenAI-compatible chat provider", () => {
  afterEach(() => {
    resetModelCatalogToBuiltin()
  })

  it("exposes web search only for providers with an implemented integration", () => {
    expect(providerSupportsWebSearch("openai")).toBe(true)
    expect(providerSupportsWebSearch("glm")).toBe(true)
    expect(providerSupportsWebSearch("anthropic")).toBe(false)
    expect(providerSupportsWebSearch("kimi")).toBe(false)
    expect(providerSupportsWebSearch("minimax")).toBe(false)
    expect(providerSupportsWebSearch("deepseek")).toBe(false)
  })

  it("keeps provider web-search capability when the remote default model changes", () => {
    applyRemoteModelCatalog({
      version: 1,
      providers: [{
        id: "openai",
        label: "OpenAI",
        default_model: "gpt-next",
        models: [{
          id: "gpt-next",
          label: "GPT Next",
          max_input_tokens: 0,
          max_output_tokens: 0,
        }],
      }],
    })

    expect(providerSupportsWebSearch("openai")).toBe(true)
  })

  it("uses the provider chat URL and bearer auth headers", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.url).toBe("https://api.minimax.chat/v1/text/chatcompletion_v2")
    expect(cfg.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer test-key",
    })
  })

  it("uses registered official URLs for GLM, KIMI, and DeepSeek", () => {
    const glm = getProviderConfig({
      ...DEFAULT_LLM_CONFIG,
      apiKeys: {
        ...DEFAULT_LLM_CONFIG.apiKeys,
        glm: "glm-key",
      },
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
    })
    const deepseek = getProviderConfig({
      ...DEFAULT_LLM_CONFIG,
      apiKeys: {
        ...DEFAULT_LLM_CONFIG.apiKeys,
        deepseek: "deepseek-key",
      },
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
    })
    const kimi = getProviderConfig({
      ...DEFAULT_LLM_CONFIG,
      apiKeys: {
        ...DEFAULT_LLM_CONFIG.apiKeys,
        kimi: "kimi-key",
      },
      selectedProvider: "kimi",
      selectedModel: "kimi-k3",
    })

    expect(glm.url).toBe("https://open.bigmodel.cn/api/paas/v4/chat/completions")
    expect(kimi.url).toBe("https://api.moonshot.cn/v1/chat/completions")
    expect(deepseek.url).toBe("https://api.deepseek.com/v1/chat/completions")
  })

  it("includes OpenAI-format tools and tool_choice in the request body", () => {
    const cfg = getProviderConfig(makeConfig())
    const body = cfg.buildBody(
      [{ role: "user", content: "read @contract.pdf" }],
      { tools: [testTool], toolChoice: "required" },
    ) as Record<string, unknown>

    expect(body.model).toBe("MiniMax-M2.7")
    expect(body.tools).toEqual([
      {
        type: "function",
        function: {
          name: "read_file",
          description: "read a file",
          parameters: testTool.function.parameters,
        },
      },
    ])
    expect(body.tool_choice).toBe("required")
  })

  it("parses content deltas", () => {
    const cfg = getProviderConfig(makeConfig())
    const event = cfg.parseStream(
      `data: {"choices":[{"delta":{"content":"hello"}}]}`,
    )

    expect(event).toEqual({ type: "content", delta: "hello" })
  })

  it("parses reasoning content deltas as thinking events", () => {
    const cfg = getProviderConfig(makeConfig())
    const event = cfg.parseStream(
      `data: {"choices":[{"delta":{"reasoning_content":"先分析材料。"}}]}`,
    )

    expect(event).toEqual({
      type: "thinking",
      index: 0,
      thinkingDelta: "先分析材料。",
    })
  })

  it("parses tool call deltas", () => {
    const cfg = getProviderConfig(makeConfig())
    const event = cfg.parseStream(
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc","function":{"name":"read_file","arguments":"{\"}}]}}]}`,
    )

    expect(event).toEqual({
      type: "tool_call",
      index: 0,
      id: "call_abc",
      name: "read_file",
      argumentsDelta: "{",
    })
  })

  it("parses every parallel tool call delta in array order", () => {
    const cfg = getProviderConfig(makeConfig())
    const events = cfg.parseStream(
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"read_file","arguments":"{\\"path\\":\\"a"}},{"index":1,"id":"call_b","function":{"name":"list_directory","arguments":"{\\"path\\":\\"b"}}]}}]}`,
    )

    expect(events).toEqual([
      {
        type: "tool_call",
        index: 0,
        id: "call_a",
        name: "read_file",
        argumentsDelta: "{\"path\":\"a",
      },
      {
        type: "tool_call",
        index: 1,
        id: "call_b",
        name: "list_directory",
        argumentsDelta: "{\"path\":\"b",
      },
    ])
  })

  it("emits content before the finish event from the same chunk", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.parseStream(
      `data: {"choices":[{"delta":{"content":"结论"},"finish_reason":"stop"}]}`,
    )).toEqual([
      { type: "content", delta: "结论" },
      { type: "finish", reason: "stop" },
    ])
  })

  it("emits reasoning before content from the same chunk", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.parseStream(
      `data: {"choices":[{"delta":{"reasoning_content":"分析","content":"结论"}}]}`,
    )).toEqual([
      { type: "thinking", index: 0, thinkingDelta: "分析" },
      { type: "content", delta: "结论" },
    ])
  })

  it("parses top-level chat-completions error frames", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.parseStream(
      `data: {"error":{"message":"upstream overloaded","type":"server_error"}}`,
    )).toEqual({
      type: "error",
      message: "upstream overloaded (server_error)",
    })
  })

  it("requests and parses chat-completions usage", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.buildBody([{ role: "user", content: "test" }])).toMatchObject({
      stream_options: { include_usage: true },
    })
    expect(cfg.parseStream(
      `data: {"choices":[],"usage":{"prompt_tokens":123,"completion_tokens":45}}`,
    )).toEqual({ type: "usage", inputTokens: 123, outputTokens: 45 })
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

  it("parses DSML tool calls embedded in non-stream content", () => {
    const cfg = getProviderConfig(makeConfig())

    expect(
      cfg.parseResponse({
        choices: [
          {
            message: {
              content: [
                "先搜索材料。",
                "<｜DSML｜tool_calls>",
                "<｜DSML｜invoke name=\"search_in_directory\">",
                "<｜DSML｜parameter name=\"path\">materials</｜DSML｜parameter>",
                "<｜DSML｜parameter name=\"query\">付款</｜DSML｜parameter>",
                "</｜DSML｜invoke>",
                "</｜DSML｜tool_calls>",
              ].join(""),
            },
          },
        ],
      }),
    ).toEqual({
      content: "先搜索材料。",
      toolCalls: [
        {
          id: "content_tool_call_0",
          type: "function",
          function: {
            name: "search_in_directory",
            arguments: "{\"path\":\"materials\",\"query\":\"付款\"}",
          },
        },
      ],
    })
  })

  it("parses reasoning content from a non-stream response", () => {
    const cfg = getProviderConfig(makeConfig())

    expect(
      cfg.parseResponse({
        choices: [
          {
            message: {
              content: "结论",
              reasoning_content: "先分析事实。",
            },
          },
        ],
      }),
    ).toEqual({
      content: "结论",
      toolCalls: [],
      thinkingBlocks: [
        {
          type: "thinking",
          thinking: "先分析事实。",
        },
      ],
    })
  })

  it("parses non-stream finish reasons", () => {
    const cfg = getProviderConfig(makeConfig())
    expect(cfg.parseResponse({
      choices: [{ finish_reason: "length", message: { content: "partial" } }],
    })).toMatchObject({ finishReason: "length" })
  })
})
