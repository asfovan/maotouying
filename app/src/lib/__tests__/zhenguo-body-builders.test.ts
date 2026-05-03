import { describe, expect, it } from "vitest"
import { getProviderConfig, type ChatMessage, type ToolDefinition } from "@/lib/llm-providers"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"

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

function makeConfig(provider: "deepseek" | "glm" | "openai"): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKey: "sk-test",
    selectedProvider: provider,
    selectedModel:
      provider === "openai"
        ? "gpt-5.4"
        : provider === "deepseek"
          ? "deepseek-v4-pro"
          : "glm-5.1",
    thinkingLevel: "high",
  }
}

describe("zhenguo body builders", () => {
  it("builds anthropic messages with system extraction and merged tool results", () => {
    const provider = getProviderConfig(makeConfig("glm"))
    const body = provider.buildBody(mixedMessages, {
      tools: [testTool],
      toolChoice: "required",
    }) as Record<string, unknown>

    expect(body.model).toBe("glm-5.1")
    expect(body.system).toBe("System prompt A\n\nSystem prompt B")
    expect(body.max_tokens).toBe(25600)
    expect(body.tool_choice).toEqual({ type: "any" })
    expect(body.thinking).toEqual({ type: "enabled" })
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

  it("keeps DeepSeek thinking mode enabled and passes prior thinking blocks back", () => {
    const provider = getProviderConfig(makeConfig("deepseek"))
    const body = provider.buildBody([
      {
        role: "assistant",
        content: "我会先检查材料。",
        thinkingBlocks: [
          {
            type: "thinking",
            thinking: "Need inspect the contract before answering.",
            signature: "sig_abc",
          },
        ],
      },
      { role: "user", content: "继续分析" },
    ]) as Record<string, unknown>

    expect(body.model).toBe("deepseek-v4-pro")
    expect(body.thinking).toEqual({ type: "enabled" })
    expect(body.messages).toEqual([
      {
        role: "assistant",
        content: [
          {
            type: "thinking",
            thinking: "Need inspect the contract before answering.",
            signature: "sig_abc",
          },
          { type: "text", text: "我会先检查材料。" },
        ],
      },
      {
        role: "user",
        content: [{ type: "text", text: "继续分析" }],
      },
    ])
  })

  it("keeps prior thinking blocks when thinking mode is disabled without enabling new thinking", () => {
    const provider = getProviderConfig({
      ...makeConfig("deepseek"),
      thinkingLevel: "off",
    })
    const body = provider.buildBody([
      {
        role: "assistant",
        content: "我会先检查材料。",
        thinkingBlocks: [
          {
            type: "thinking",
            thinking: "Need inspect the contract before answering.",
            signature: "sig_abc",
          },
        ],
      },
      { role: "user", content: "继续分析" },
    ]) as Record<string, unknown>

    expect(body.thinking).toBeUndefined()
    expect(body.messages).toEqual([
      {
        role: "assistant",
        content: [
          {
            type: "thinking",
            thinking: "Need inspect the contract before answering.",
            signature: "sig_abc",
          },
          { type: "text", text: "我会先检查材料。" },
        ],
      },
      {
        role: "user",
        content: [{ type: "text", text: "继续分析" }],
      },
    ])
  })

  it("anthropic-style providers send thinking only as {type:enabled} per gateway spec", () => {
    const offProvider = getProviderConfig({ ...makeConfig("glm"), thinkingLevel: "off" })
    const offBody = offProvider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
    expect(offBody.thinking).toBeUndefined()

    for (const level of ["high", "xhigh"] as const) {
      const provider = getProviderConfig({ ...makeConfig("glm"), thinkingLevel: level })
      const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
      expect(body.thinking).toEqual({ type: "enabled" })
      expect(body.thinking).not.toHaveProperty("budget_tokens")
    }
  })

  it("maps thinking levels to responses reasoning effort and includes summary auto", () => {
    for (const level of ["high", "xhigh"] as const) {
      const provider = getProviderConfig({ ...makeConfig("openai"), thinkingLevel: level })
      const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
      expect(body.reasoning).toEqual({ effort: level, summary: "auto" })
    }

    const offProvider = getProviderConfig({ ...makeConfig("openai"), thinkingLevel: "off" })
    const offBody = offProvider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
    expect(offBody.reasoning).toBeUndefined()
  })

  it("builds responses input with function call items and reasoning", () => {
    const provider = getProviderConfig(makeConfig("openai"))
    const body = provider.buildBody(mixedMessages, {
      tools: [testTool],
      toolChoice: "required",
    }) as Record<string, unknown>

    expect(body.model).toBe("gpt-5.4")
    expect(body.store).toBe(false)
    expect(body.reasoning).toEqual({ effort: "high", summary: "auto" })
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
