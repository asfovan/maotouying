import type { ChatMessage, ToolDefinition } from "@/lib/llm-providers"
import { getModel } from "@/lib/zhenguo-models"
import type { LlmConfig } from "@/stores/app-store"

export const DEFAULT_MAX_INPUT_CONTEXT_TOKENS = 204_800
export const MIN_MAX_INPUT_CONTEXT_TOKENS = 32_768
export const INPUT_CONTEXT_SAFETY_RATIO = 0.9
export const CHAT_COMPACTION_TRIGGER_RATIO = 0.75
export const CHAT_COMPACTION_TARGET_RATIO = 0.55
export const MAX_COMPACTION_SUMMARY_TOKENS = 8_000

export interface ChatRequestTokenEstimate {
  messages: number
  tools: number
  total: number
}

export interface ChatContextBudget {
  configuredInputTokens: number
  modelInputTokens: number
  effectiveInputTokens: number
  estimatedInputTokens: number
  usageRatio: number
}

export class LlmContextBudgetExceededError extends Error {
  readonly estimatedInputTokens: number
  readonly effectiveInputTokens: number

  constructor(estimatedInputTokens: number, effectiveInputTokens: number) {
    super(
      `请求上下文过长：预计 ${estimatedInputTokens.toLocaleString()} tokens，`
      + `当前模型安全上限为 ${effectiveInputTokens.toLocaleString()} tokens。请缩小材料范围或新建对话。`,
    )
    this.name = "LlmContextBudgetExceededError"
    this.estimatedInputTokens = estimatedInputTokens
    this.effectiveInputTokens = effectiveInputTokens
  }
}

export function normalizeMaxInputContextTokens(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MAX_INPUT_CONTEXT_TOKENS
  }
  return Math.max(MIN_MAX_INPUT_CONTEXT_TOKENS, Math.floor(value))
}

export function getModelInputTokenLimit(config: Pick<LlmConfig, "selectedProvider" | "selectedModel">): number {
  return getModel(config.selectedProvider, config.selectedModel).maxInputTokens
}

export function getModelOutputTokenLimit(config: Pick<LlmConfig, "selectedProvider" | "selectedModel">): number {
  return getModel(config.selectedProvider, config.selectedModel).maxOutputTokens
}

export function getEffectiveInputTokenBudget(
  config: Pick<LlmConfig, "selectedProvider" | "selectedModel" | "maxInputContextTokens">,
): number {
  const configured = normalizeMaxInputContextTokens(config.maxInputContextTokens)
  return Math.floor(Math.min(configured, getModelInputTokenLimit(config)) * INPUT_CONTEXT_SAFETY_RATIO)
}

export function getMaxOutputTokens(
  config: Pick<LlmConfig, "selectedProvider" | "selectedModel">,
  requested?: number,
): number {
  const modelLimit = getModelOutputTokenLimit(config)
  if (typeof requested !== "number" || !Number.isFinite(requested)) {
    return modelLimit
  }
  return Math.max(1, Math.min(modelLimit, Math.floor(requested)))
}

/**
 * Conservative tokenizer-independent estimate. Chinese/CJK characters are
 * counted roughly one-to-one while Latin text receives the usual ~4 chars per
 * token allowance. Extra structural overhead is added by the callers below.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0

  let ascii = 0
  let nonAscii = 0
  for (const character of text) {
    if (character.codePointAt(0)! <= 0x7f) {
      ascii += 1
    } else {
      nonAscii += 1
    }
  }

  return Math.ceil(ascii / 4 + nonAscii * 1.1)
}

function estimateUnknownTokens(value: unknown): number {
  try {
    return estimateTextTokens(JSON.stringify(value))
  } catch {
    return 16
  }
}

export function estimateChatMessageTokens(message: ChatMessage): number {
  let tokens = 8 + estimateTextTokens(message.content)
  if (message.tool_call_id) {
    tokens += 4 + estimateTextTokens(message.tool_call_id)
  }
  for (const call of message.tool_calls ?? []) {
    tokens += 12
      + estimateTextTokens(call.id)
      + estimateTextTokens(call.function.name)
      + estimateTextTokens(call.function.arguments)
  }
  for (const block of message.thinkingBlocks ?? []) {
    tokens += 8 + estimateTextTokens(
      block.type === "thinking" ? block.thinking : block.data,
    )
  }
  return tokens
}

export function estimateToolDefinitionTokens(tool: ToolDefinition): number {
  return 20
    + estimateTextTokens(tool.function.name)
    + estimateTextTokens(tool.function.description)
    + estimateUnknownTokens(tool.function.parameters)
}

export function estimateChatRequestTokens(
  messages: readonly ChatMessage[],
  tools: readonly ToolDefinition[] = [],
): ChatRequestTokenEstimate {
  const messageTokens = messages.reduce(
    (total, message) => total + estimateChatMessageTokens(message),
    0,
  )
  const toolTokens = tools.reduce(
    (total, tool) => total + estimateToolDefinitionTokens(tool),
    0,
  )
  return {
    messages: messageTokens,
    tools: toolTokens,
    total: 64 + messageTokens + toolTokens,
  }
}

export function getChatContextBudget(
  config: Pick<LlmConfig, "selectedProvider" | "selectedModel" | "maxInputContextTokens">,
  messages: readonly ChatMessage[],
  tools: readonly ToolDefinition[] = [],
): ChatContextBudget {
  const configuredInputTokens = normalizeMaxInputContextTokens(config.maxInputContextTokens)
  const modelInputTokens = getModelInputTokenLimit(config)
  const effectiveInputTokens = getEffectiveInputTokenBudget(config)
  const estimatedInputTokens = estimateChatRequestTokens(messages, tools).total
  return {
    configuredInputTokens,
    modelInputTokens,
    effectiveInputTokens,
    estimatedInputTokens,
    usageRatio: effectiveInputTokens > 0 ? estimatedInputTokens / effectiveInputTokens : 1,
  }
}

export function assertChatRequestFitsContext(
  config: Pick<LlmConfig, "selectedProvider" | "selectedModel" | "maxInputContextTokens">,
  messages: readonly ChatMessage[],
  tools: readonly ToolDefinition[] = [],
): ChatContextBudget {
  const budget = getChatContextBudget(config, messages, tools)
  if (budget.estimatedInputTokens > budget.effectiveInputTokens) {
    throw new LlmContextBudgetExceededError(
      budget.estimatedInputTokens,
      budget.effectiveInputTokens,
    )
  }
  return budget
}
