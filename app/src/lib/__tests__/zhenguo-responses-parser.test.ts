import { describe, expect, it } from "vitest"
import { getProviderConfig } from "@/lib/llm-providers"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"

function makeOpenAiConfig(): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKeys: {
      ...DEFAULT_LLM_CONFIG.apiKeys,
      openai: "sk-test",
    },
    selectedProvider: "openai",
    selectedModel: "gpt-5.6-sol",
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
