import { describe, expect, it } from "vitest"
import { getProviderConfig } from "@/lib/llm-providers"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"

function makeClaudeConfig(): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKey: "sk-test",
    selectedProvider: "glm",
    selectedModel: "glm-5.1",
  }
}

describe("zhenguo claude parser", () => {
  it("parses anthropic streaming events into shared stream events", () => {
    const provider = getProviderConfig(makeClaudeConfig())
    const events = [
      "event: message_start",
      "data: {\"type\":\"message_start\"}",
      "event: content_block_start",
      "data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\"}}",
      "event: content_block_delta",
      "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"你好\"}}",
      "event: content_block_start",
      "data: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"thinking\"}}",
      "event: content_block_delta",
      "data: {\"type\":\"content_block_delta\",\"content_block_index\":1,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"先读取合同。\"}}",
      "event: content_block_delta",
      "data: {\"type\":\"content_block_delta\",\"content_block_index\":1,\"delta\":{\"type\":\"signature_delta\",\"signature\":\"sig_123\"}}",
      "event: content_block_start",
      "data: {\"type\":\"content_block_start\",\"index\":2,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_123\",\"name\":\"read_file\"}}",
      "event: content_block_delta",
      "data: {\"type\":\"content_block_delta\",\"content_block_index\":2,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"path\\\":\\\"/case/\"}}",
      "event: content_block_delta",
      "data: {\"type\":\"content_block_delta\",\"content_block_index\":2,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"contract.md\\\"}\"}}",
      "event: message_delta",
      "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"tool_use\"}}",
      "event: message_stop",
      "data: {\"type\":\"message_stop\"}",
    ]
      .map((line) => provider.parseStream(line))
      .filter((event) => event !== null)

    expect(events).toEqual([
      { type: "content", delta: "你好" },
      {
        type: "thinking",
        index: 1,
        block: {
          type: "thinking",
          thinking: "",
        },
      },
      {
        type: "thinking",
        index: 1,
        thinkingDelta: "先读取合同。",
      },
      {
        type: "thinking",
        index: 1,
        signatureDelta: "sig_123",
      },
      {
        type: "tool_call",
        index: 2,
        id: "toolu_123",
        name: "read_file",
        argumentsDelta: "",
      },
      {
        type: "tool_call",
        index: 2,
        argumentsDelta: "{\"path\":\"/case/",
      },
      {
        type: "tool_call",
        index: 2,
        argumentsDelta: "contract.md\"}",
      },
      {
        type: "finish",
        reason: "tool_calls",
      },
    ])
  })

  it("parses anthropic non-stream responses", () => {
    const provider = getProviderConfig(makeClaudeConfig())

    expect(
      provider.parseResponse({
        content: [
          { type: "text", text: "分析完成" },
          { type: "tool_use", id: "toolu_456", name: "read_file", input: { path: "/case/a.md" } },
        ],
        stop_reason: "tool_use",
      }),
    ).toEqual({
      content: "分析完成",
      toolCalls: [
        {
          id: "toolu_456",
          type: "function",
          function: {
            name: "read_file",
            arguments: "{\"path\":\"/case/a.md\"}",
          },
        },
      ],
    })
  })
})
