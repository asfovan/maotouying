import { describe, expect, it } from "vitest"
import { getProviderConfig, type ChatMessage, type ToolDefinition } from "@/lib/llm-providers"
import type { LlmConfig } from "@/stores/app-store"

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

const mixedMessages: ChatMessage[] = [
  { role: "system", content: "System prompt A" },
  { role: "system", content: "System prompt B" },
  { role: "user", content: "请检查合同" },
  {
    role: "assistant",
    content: "我先读取文件。",
    tool_calls: [
      {
        id: "call_1",
        type: "function",
        function: {
          name: "read_file",
          arguments: "{\"path\":\"/cases/contract-a.md\"}",
        },
      },
      {
        id: "call_2",
        type: "function",
        function: {
          name: "read_file",
          arguments: "not-json",
        },
      },
    ],
  },
  { role: "tool", tool_call_id: "call_1", content: "合同 A 内容" },
  { role: "tool", tool_call_id: "call_2", content: "合同 B 内容" },
  { role: "user", content: "继续分析" },
]

function makeConfig(channel: "claude" | "openai"): LlmConfig {
  return {
    provider: "zhenguoai",
    apiKey: "",
    model: "",
    customEndpoint: "",
    maxContextSize: 204800,
    zhenguoClaudeApiKey: "claude-key",
    zhenguoOpenaiApiKey: "openai-key",
    zhenguoChannel: channel,
    zhenguoModel: channel === "claude" ? "claude-opus-4-7" : "gpt-5.4",
    zhenguoReasoningEffort: "high",
    ocrEngine: "disabled",
    ocrApiUrl: "https://api.z.ai/api/paas/v4/layout_parsing",
    ocrApiKey: "",
    ocrModel: "glm-ocr",
  }
}

describe("zhenguo body builders", () => {
  it("builds anthropic messages with system extraction and merged tool results", () => {
    const provider = getProviderConfig(makeConfig("claude"))
    const body = provider.buildBody(mixedMessages, {
      tools: [testTool],
      toolChoice: "required",
    }) as Record<string, unknown>

    expect(body.model).toBe("claude-opus-4-7")
    expect(body.system).toBe("System prompt A\n\nSystem prompt B")
    expect(body.max_tokens).toBe(25600)
    expect(body.tool_choice).toEqual({ type: "any" })
    expect(body.thinking).toEqual({ type: "enabled", budget_tokens: 16000 })
    expect(body.tools).toEqual([
      {
        name: "read_file",
        description: "read a file",
        input_schema: testTool.function.parameters,
      },
    ])

    expect(body.messages).toEqual([
      {
        role: "user",
        content: [{ type: "text", text: "请检查合同" }],
      },
      {
        role: "assistant",
        content: [
          { type: "text", text: "我先读取文件。" },
          {
            type: "tool_use",
            id: "call_1",
            name: "read_file",
            input: { path: "/cases/contract-a.md" },
          },
          {
            type: "tool_use",
            id: "call_2",
            name: "read_file",
            input: {},
          },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "call_1", content: "合同 A 内容" },
          { type: "tool_result", tool_use_id: "call_2", content: "合同 B 内容" },
        ],
      },
      {
        role: "user",
        content: [{ type: "text", text: "继续分析" }],
      },
    ])
  })

  it("builds responses input with function call items and reasoning", () => {
    const provider = getProviderConfig(makeConfig("openai"))
    const body = provider.buildBody(mixedMessages, {
      tools: [testTool],
      toolChoice: "required",
    }) as Record<string, unknown>

    expect(body.model).toBe("gpt-5.4")
    expect(body.store).toBe(false)
    expect(body.reasoning).toEqual({ effort: "high" })
    expect(body.tool_choice).toBe("required")
    expect(body.instructions).toBe("System prompt A\n\nSystem prompt B")
    expect(body.tools).toEqual([
      {
        type: "function",
        name: "read_file",
        description: "read a file",
        parameters: testTool.function.parameters,
      },
    ])
    expect(body.input).toEqual([
      {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "请检查合同" }],
      },
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "我先读取文件。" }],
      },
      {
        type: "function_call",
        call_id: "call_1",
        name: "read_file",
        arguments: "{\"path\":\"/cases/contract-a.md\"}",
      },
      {
        type: "function_call",
        call_id: "call_2",
        name: "read_file",
        arguments: "not-json",
      },
      {
        type: "function_call_output",
        call_id: "call_1",
        output: "合同 A 内容",
      },
      {
        type: "function_call_output",
        call_id: "call_2",
        output: "合同 B 内容",
      },
      {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "继续分析" }],
      },
    ])
  })
})
