import { describe, expect, it } from "vitest"
import { getProviderConfig } from "@/lib/llm-providers"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"

function makeClaudeConfig(): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKeys: {
      ...DEFAULT_LLM_CONFIG.apiKeys,
      anthropic: "sk-test",
    },
    selectedProvider: "anthropic",
    selectedModel: "claude-opus-4-8",
  }
}

function makeOpenAIConfig(): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKeys: {
      ...DEFAULT_LLM_CONFIG.apiKeys,
      openai: "sk-test",
    },
    selectedProvider: "openai",
    selectedModel: "gpt-5.6-luna",
  }
}

describe("zhenguo claude parser", () => {
  it("parses anthropic error frames", () => {
    const provider = getProviderConfig(makeClaudeConfig())
    expect(provider.parseStream(
      `data: {"type":"error","error":{"message":"overloaded","type":"overloaded_error"}}`,
    )).toEqual({
      type: "error",
      message: "overloaded (overloaded_error)",
    })
  })

  it("parses anthropic input and output usage", () => {
    const provider = getProviderConfig(makeClaudeConfig())
    expect(provider.parseStream(
      `data: {"type":"message_start","message":{"usage":{"input_tokens":321}}}`,
    )).toEqual([
      { type: "thinking", index: 0, block: { type: "thinking", thinking: "" } },
      { type: "usage", inputTokens: 321, outputTokens: undefined },
    ])
    expect(provider.parseStream(
      `data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":54}}`,
    )).toEqual([
      { type: "usage", inputTokens: undefined, outputTokens: 54 },
      { type: "finish", reason: "stop" },
    ])
  })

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
      {
        type: "thinking",
        index: 0,
        block: { type: "thinking", thinking: "" },
      },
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

  it("emits a thinking placeholder on anthropic message_start when thinking is enabled", () => {
    const config: LlmConfig = { ...makeClaudeConfig(), thinkingLevel: "high" }
    const provider = getProviderConfig(config)

    expect(
      provider.parseStream(
        "data: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\"}}",
      ),
    ).toEqual({
      type: "thinking",
      index: 0,
      block: { type: "thinking", thinking: "" },
    })
  })

  it("does not emit an empty thinking block when reasoning is disabled", () => {
    const provider = getProviderConfig(makeClaudeConfig())
    provider.buildBody([{ role: "user", content: "test" }], { reasoningMode: "disabled" })
    expect(provider.parseStream(
      `data: {"type":"message_start","message":{"id":"msg_1"}}`,
    )).toBeNull()
  })

  it("keeps Claude thinking enabled regardless of the ordinary-model switch", () => {
    const provider = getProviderConfig(makeClaudeConfig())

    expect(
      provider.parseStream(
        "data: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\"}}",
      ),
    ).toEqual({
      type: "thinking",
      index: 0,
      block: { type: "thinking", thinking: "" },
    })
  })

  it("parses openai responses streaming reasoning events", () => {
    const provider = getProviderConfig(makeOpenAIConfig())
    const events = [
      "data: {\"type\":\"response.output_item.added\",\"output_index\":0,\"item\":{\"type\":\"reasoning\"}}",
      "data: {\"type\":\"response.reasoning_summary_text.delta\",\"output_index\":0,\"delta\":\"先回顾问题。\"}",
      "data: {\"type\":\"response.reasoning_summary_text.delta\",\"output_index\":0,\"delta\":\"再列出步骤。\"}",
      "data: {\"type\":\"response.output_item.added\",\"output_index\":1,\"item\":{\"type\":\"message\"}}",
      "data: {\"type\":\"response.output_text.delta\",\"output_index\":1,\"delta\":\"答案是 2、3、5、7。\"}",
      "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}",
    ]
      .map((line) => provider.parseStream(line))
      .filter((event) => event !== null)

    expect(events).toEqual([
      {
        type: "thinking",
        index: 0,
        block: { type: "thinking", thinking: "" },
      },
      {
        type: "thinking",
        index: 0,
        thinkingDelta: "先回顾问题。",
      },
      {
        type: "thinking",
        index: 0,
        thinkingDelta: "再列出步骤。",
      },
      {
        type: "content",
        delta: "答案是 2、3、5、7。",
      },
      {
        type: "finish",
        reason: "stop",
      },
    ])
  })

  it("parses openai responses reasoning envelope as a visible thinking placeholder", () => {
    const provider = getProviderConfig(makeOpenAIConfig())
    const events = [
      "data: {\"type\":\"response.created\",\"response\":{\"reasoning\":{\"effort\":\"high\",\"summary\":\"auto\"}}}",
      "data: {\"type\":\"response.output_item.added\",\"output_index\":1,\"item\":{\"type\":\"message\"}}",
      "data: {\"type\":\"response.output_text.delta\",\"output_index\":1,\"delta\":\"分析完成。\"}",
      "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"reasoning\":{\"effort\":\"high\",\"summary\":\"auto\"},\"usage\":{\"output_tokens_details\":{\"reasoning_tokens\":512}}}}",
    ]
      .map((line) => provider.parseStream(line))
      .filter((event) => event !== null)

    expect(events).toEqual([
      {
        type: "thinking",
        index: 0,
        block: { type: "thinking", thinking: "" },
      },
      {
        type: "content",
        delta: "分析完成。",
      },
      {
        type: "finish",
        reason: "stop",
      },
    ])
  })

  it("parses openai responses reasoning summary done events", () => {
    const provider = getProviderConfig(makeOpenAIConfig())

    expect(
      provider.parseStream(
        "data: {\"type\":\"response.reasoning_summary_text.done\",\"output_index\":0,\"summary_index\":1,\"text\":\"先核对材料，再形成结论。\"}",
      ),
    ).toEqual({
      type: "thinking",
      index: 1,
      block: { type: "thinking", thinking: "先核对材料，再形成结论。" },
    })
  })

  it("parses openai responses non-stream payload with reasoning summary", () => {
    const provider = getProviderConfig(makeOpenAIConfig())

    expect(
      provider.parseResponse({
        output: [
          {
            type: "reasoning",
            summary: [
              { type: "summary_text", text: "先确认范围。" },
              { type: "summary_text", text: "再筛选素数。" },
            ],
          },
          {
            type: "message",
            content: [{ type: "output_text", text: "2、3、5、7。" }],
          },
        ],
      }),
    ).toEqual({
      content: "2、3、5、7。",
      toolCalls: [],
      thinkingBlocks: [
        {
          type: "thinking",
          thinking: "先确认范围。再筛选素数。",
        },
      ],
    })
  })

  it("parses openai responses non-stream reasoning usage as a thinking placeholder", () => {
    const provider = getProviderConfig(makeOpenAIConfig())

    expect(
      provider.parseResponse({
        reasoning: { effort: "high", summary: null },
        usage: { output_tokens_details: { reasoning_tokens: 832 } },
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: "已完成分析。" }],
          },
        ],
      }),
    ).toEqual({
      content: "已完成分析。",
      toolCalls: [],
      thinkingBlocks: [
        {
          type: "thinking",
          thinking: "",
        },
      ],
    })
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
      finishReason: "tool_calls",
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
