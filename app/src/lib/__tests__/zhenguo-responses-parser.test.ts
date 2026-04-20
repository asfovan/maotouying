import { describe, expect, it } from "vitest"
import { getProviderConfig } from "@/lib/llm-providers"
import type { LlmConfig } from "@/stores/app-store"

function makeOpenAiConfig(): LlmConfig {
  return {
    provider: "zhenguoai",
    apiKey: "",
    model: "",
    customEndpoint: "",
    maxContextSize: 204800,
    zhenguoClaudeApiKey: "claude-key",
    zhenguoOpenaiApiKey: "openai-key",
    zhenguoChannel: "openai",
    zhenguoModel: "gpt-5.4",
    zhenguoReasoningEffort: "high",
    ocrEngine: "disabled",
    ocrApiUrl: "https://api.z.ai/api/paas/v4/layout_parsing",
    ocrApiKey: "",
    ocrModel: "glm-ocr",
  }
}

describe("zhenguo responses parser", () => {
  it("parses responses streaming events into shared stream events", () => {
    const provider = getProviderConfig(makeOpenAiConfig())
    const events = [
      "event: response.created",
      "data: {\"type\":\"response.created\"}",
      "event: response.output_text.delta",
      "data: {\"type\":\"response.output_text.delta\",\"delta\":\"你好\"}",
      "event: response.output_item.added",
      "data: {\"type\":\"response.output_item.added\",\"output_index\":1,\"item\":{\"type\":\"function_call\",\"call_id\":\"call_abc\",\"name\":\"read_file\"}}",
      "event: response.function_call_arguments.delta",
      "data: {\"type\":\"response.function_call_arguments.delta\",\"output_index\":1,\"delta\":\"{\\\"path\\\":\\\"/case/\"}",
      "event: response.function_call_arguments.delta",
      "data: {\"type\":\"response.function_call_arguments.delta\",\"output_index\":1,\"delta\":\"contract.md\\\"}\"}",
      "event: response.completed",
      "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}",
    ]
      .map((line) => provider.parseStream(line))
      .filter((event) => event !== null)

    expect(events).toEqual([
      { type: "content", delta: "你好" },
      {
        type: "tool_call",
        index: 1,
        id: "call_abc",
        name: "read_file",
        argumentsDelta: "",
      },
      {
        type: "tool_call",
        index: 1,
        argumentsDelta: "{\"path\":\"/case/",
      },
      {
        type: "tool_call",
        index: 1,
        argumentsDelta: "contract.md\"}",
      },
      {
        type: "finish",
        reason: "stop",
      },
    ])
  })

  it("parses responses non-stream responses", () => {
    const provider = getProviderConfig(makeOpenAiConfig())

    expect(
      provider.parseResponse({
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: "已完成分析" }],
          },
          {
            type: "function_call",
            call_id: "call_xyz",
            name: "read_file",
            arguments: "{\"path\":\"/case/b.md\"}",
          },
        ],
      }),
    ).toEqual({
      content: "已完成分析",
      toolCalls: [
        {
          id: "call_xyz",
          type: "function",
          function: {
            name: "read_file",
            arguments: "{\"path\":\"/case/b.md\"}",
          },
        },
      ],
    })
  })
})
