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

function makeConfig(
  provider: "anthropic" | "deepseek" | "glm" | "kimi" | "minimax" | "openai",
): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKeys: {
      ...DEFAULT_LLM_CONFIG.apiKeys,
      [provider]: "sk-test",
    },
    selectedProvider: provider,
    selectedModel:
      provider === "openai"
        ? "gpt-5.6-terra"
        : provider === "anthropic"
          ? "claude-fable-5"
          : provider === "deepseek"
            ? "deepseek-v4-pro"
            : provider === "kimi"
              ? "kimi-k3"
              : provider === "minimax"
                ? "MiniMax-M2.7"
                : "glm-5.1",
    thinkingLevel: "high",
    thinkingLevelsByModel: undefined,
  }
}

describe("zhenguo body builders", () => {
  it("keeps only leading system messages privileged for Anthropic and Responses", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "首部系统" },
      { role: "user", content: "问题" },
      { role: "assistant", content: "未完正文" },
      { role: "system", content: "请继续且不要调用工具" },
    ]
    const anthropic = getProviderConfig(makeConfig("anthropic")).buildBody(messages) as {
      system?: string
      messages?: Array<{ role: string; content: Array<{ text?: string }> }>
    }
    const responses = getProviderConfig(makeConfig("openai")).buildBody(messages) as {
      instructions?: string
      input?: Array<{ role?: string; content?: Array<{ text?: string }> }>
    }

    expect(anthropic.system).toBe("首部系统")
    expect(anthropic.messages?.at(-1)).toEqual({
      role: "user",
      content: [{
        type: "text",
        text: "<system_instruction>\n请继续且不要调用工具\n</system_instruction>",
      }],
    })
    expect(responses.instructions).toBe("首部系统")
    expect(responses.input?.at(-1)).toEqual({
      type: "message",
      role: "user",
      content: [{
        type: "input_text",
        text: "<system_instruction>\n请继续且不要调用工具\n</system_instruction>",
      }],
    })
  })

  it("builds anthropic messages with system extraction and merged tool results", () => {
    const provider = getProviderConfig(makeConfig("anthropic"))
    const body = provider.buildBody(mixedMessages, {
      tools: [testTool],
      toolChoice: "required",
    }) as Record<string, unknown>

    expect(body.model).toBe("claude-fable-5")
    expect(body.system).toBe("System prompt A\n\nSystem prompt B")
    expect(body.max_tokens).toBe(32000)
    expect(body.tool_choice).toEqual({ type: "any" })
    expect(body.thinking).toEqual({ type: "adaptive" })
    expect(body.output_config).toEqual({ effort: "xhigh" })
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

  it("builds OpenAI-compatible chat completions bodies for third-party providers", () => {
    const provider = getProviderConfig(makeConfig("deepseek"))
    const body = provider.buildBody(mixedMessages, {
      tools: [testTool],
      toolChoice: "required",
    }) as Record<string, unknown>

    expect(body.model).toBe("deepseek-v4-pro")
    expect(body.stream).toBe(true)
    expect(body.max_tokens).toBe(8192)
    expect(body.thinking).toEqual({ type: "enabled" })
    expect(body.reasoning_effort).toBe("high")
    expect(body.tool_choice).toBe("required")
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
    expect(body.messages).toEqual([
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
    ])
  })

  it("passes prior thinking blocks to OpenAI-compatible providers that accept reasoning_content", () => {
    const provider = getProviderConfig({
      ...makeConfig("deepseek"),
      thinkingLevel: "high",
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

    expect(body.thinking).toEqual({ type: "enabled" })
    expect(body.messages).toEqual([
      {
        role: "assistant",
        content: "我会先检查材料。",
        reasoning_content: "Need inspect the contract before answering.",
      },
      { role: "user", content: "继续分析" },
    ])
  })

  it.each(["low", "high", "max"] as const)(
    "always enables DeepSeek thinking and forwards reasoning_effort=%s",
    (effortLevel) => {
      const provider = getProviderConfig({
        ...makeConfig("deepseek"),
        effortLevel,
        thinkingLevel: "off",
      })
      const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>

      expect(body.thinking).toEqual({ type: "enabled" })
      expect(body.reasoning_effort).toBe(effortLevel)
    },
  )

  it("builds KIMI K3 requests with official reasoning and output fields", () => {
    const provider = getProviderConfig({
      ...makeConfig("kimi"),
      effortLevel: "max",
    })
    const body = provider.buildBody([
      {
        role: "assistant",
        content: "我会继续核对材料。",
        thinkingBlocks: [{ type: "thinking", thinking: "先检查前序证据。" }],
      },
      { role: "user", content: "继续分析" },
    ]) as Record<string, unknown>

    expect(body.model).toBe("kimi-k3")
    expect(body.reasoning_effort).toBe("max")
    expect(body.max_completion_tokens).toBe(131072)
    expect(body.max_tokens).toBeUndefined()
    expect(body.messages).toEqual([
      {
        role: "assistant",
        content: "我会继续核对材料。",
        reasoning_content: "先检查前序证据。",
      },
      { role: "user", content: "继续分析" },
    ])
  })

  it("sends disabled thinking for GLM when the thinking toggle is off", () => {
    const provider = getProviderConfig({ ...makeConfig("glm"), thinkingLevel: "off" })
    const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
    expect(body.thinking).toEqual({ type: "disabled" })
  })

  it.each([
    ["off", false],
    ["high", true],
  ] as const)("sets MiniMax reasoning_split explicitly for thinkingLevel=%s", (thinkingLevel, expected) => {
    const provider = getProviderConfig({ ...makeConfig("minimax"), thinkingLevel })
    const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
    expect(body.reasoning_split).toBe(expected)
  })

  it("maps all effort levels to Claude adaptive thinking independently of thinkingLevel", () => {
    for (const level of ["high", "xhigh", "max"] as const) {
      const provider = getProviderConfig({
        ...makeConfig("anthropic"),
        effortLevel: level,
        thinkingLevel: "off",
      })
      const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
      expect(body.thinking).toEqual({ type: "adaptive" })
      expect(body.output_config).toEqual({ effort: level })
    }
  })

  it("maps all effort levels to responses reasoning independently of thinkingLevel", () => {
    for (const level of ["high", "xhigh", "max"] as const) {
      const provider = getProviderConfig({
        ...makeConfig("openai"),
        effortLevel: level,
        thinkingLevel: "off",
      })
      const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
      expect(body.reasoning).toEqual({ effort: level, summary: "auto" })
      expect(body.max_output_tokens).toBe(32000)
    }
  })

  it("uses minimal reasoning for deterministic document organization requests", () => {
    const openaiBody = getProviderConfig(makeConfig("openai")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "minimal" },
    ) as Record<string, unknown>
    const anthropicBody = getProviderConfig(makeConfig("anthropic")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "minimal" },
    ) as Record<string, unknown>
    const deepseekBody = getProviderConfig(makeConfig("deepseek")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "minimal" },
    ) as Record<string, unknown>
    const kimiBody = getProviderConfig(makeConfig("kimi")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "minimal" },
    ) as Record<string, unknown>
    const glmBody = getProviderConfig(makeConfig("glm")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "minimal" },
    ) as Record<string, unknown>
    const minimaxBody = getProviderConfig(makeConfig("minimax")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "minimal" },
    ) as Record<string, unknown>

    expect(openaiBody.reasoning).toEqual({ effort: "low", summary: "auto" })
    expect(anthropicBody.output_config).toEqual({ effort: "low" })
    expect(deepseekBody.reasoning_effort).toBe("low")
    expect(kimiBody.reasoning_effort).toBe("low")
    expect(glmBody.thinking).toEqual({ type: "disabled" })
    expect(minimaxBody.reasoning_split).toBe(false)
  })

  it("disables reasoning for deterministic long-document requests when the provider supports it", () => {
    const openaiBody = getProviderConfig(makeConfig("openai")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "disabled" },
    ) as Record<string, unknown>
    const anthropicBody = getProviderConfig(makeConfig("anthropic")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "disabled" },
    ) as Record<string, unknown>
    const deepseekBody = getProviderConfig(makeConfig("deepseek")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "disabled" },
    ) as Record<string, unknown>
    const kimiBody = getProviderConfig(makeConfig("kimi")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "disabled" },
    ) as Record<string, unknown>
    const glmBody = getProviderConfig(makeConfig("glm")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "disabled" },
    ) as Record<string, unknown>
    const minimaxBody = getProviderConfig(makeConfig("minimax")).buildBody(
      [{ role: "user", content: "整理正文" }],
      { reasoningMode: "disabled" },
    ) as Record<string, unknown>

    expect(openaiBody.reasoning).toBeUndefined()
    expect(anthropicBody.thinking).toBeUndefined()
    expect(anthropicBody.output_config).toBeUndefined()
    expect(deepseekBody.thinking).toEqual({ type: "enabled" })
    expect(deepseekBody.reasoning_effort).toBe("low")
    expect(kimiBody.reasoning_effort).toBe("low")
    expect(glmBody.thinking).toEqual({ type: "disabled" })
    expect(minimaxBody.reasoning_split).toBe(false)
  })

  it("does not send native search fields to unsupported models when the preference is on", () => {
    for (const providerId of ["anthropic", "kimi", "minimax", "deepseek"] as const) {
      const provider = getProviderConfig({
        ...makeConfig(providerId),
        webSearchEnabled: true,
      })
      const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>
      expect(body.tools).toBeUndefined()
    }
  })

  it("adds the native search tool to supported OpenAI responses", () => {
    const provider = getProviderConfig({
      ...makeConfig("openai"),
      webSearchEnabled: true,
    })
    const body = provider.buildBody([{ role: "user", content: "hi" }]) as Record<string, unknown>

    expect(body.tools).toEqual([{ type: "web_search" }])
  })

  it("builds responses input with function call items and reasoning", () => {
    const provider = getProviderConfig(makeConfig("openai"))
    const body = provider.buildBody(mixedMessages, {
      tools: [testTool],
      toolChoice: "required",
    }) as Record<string, unknown>

    expect(body.model).toBe("gpt-5.6-terra")
    expect(body.store).toBe(false)
    expect(body.reasoning).toEqual({ effort: "xhigh", summary: "auto" })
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
