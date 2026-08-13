import type { ChatMessage, ToolDefinition } from "@/lib/llm-providers"
import {
  getModel,
  PROVIDER_CJK_TOKEN_RATIOS,
  type ProviderId,
} from "@/lib/zhenguo-models"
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
function isCjkLike(character: string): boolean {
  const code = character.codePointAt(0) ?? 0
  return (
    (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0x3000 && code <= 0x303f)
    || (code >= 0x3040 && code <= 0x30ff)
    || (code >= 0xac00 && code <= 0xd7af)
  )
}

function estimateNonCjkTokens(segment: string): number {
  const normalized = segment.trim()
  if (!normalized) return 0
  const words = normalized.match(/[A-Za-z0-9]+(?:[-_./][A-Za-z0-9]+)*/g) ?? []
  const punctuation = normalized.match(/[^\sA-Za-z0-9]/g) ?? []
  return words.length * 1.3 + punctuation.length * 0.35
}

export function estimateTextTokens(text: string, providerId: ProviderId = "openai"): number {
  if (!text) return 0
  let tokens = 0
  let nonCjkBuffer = ""
  const cjkRatio = PROVIDER_CJK_TOKEN_RATIOS[providerId]

  for (const character of text) {
    if (isCjkLike(character)) {
      tokens += estimateNonCjkTokens(nonCjkBuffer)
      nonCjkBuffer = ""
      tokens += cjkRatio
    } else {
      nonCjkBuffer += character
    }
  }
  tokens += estimateNonCjkTokens(nonCjkBuffer)
  return Math.max(1, Math.ceil(tokens))
}

function estimateUnknownTokens(value: unknown, providerId: ProviderId): number {
  try {
    return estimateTextTokens(JSON.stringify(value), providerId)
  } catch {
    return 16
  }
}

export function estimateChatMessageTokens(
  message: ChatMessage,
  providerId: ProviderId = "openai",
): number {
  let tokens = 8 + estimateTextTokens(message.content, providerId)
  if (message.tool_call_id) {
    tokens += 4 + estimateTextTokens(message.tool_call_id, providerId)
  }
  for (const call of message.tool_calls ?? []) {
    tokens += 12
      + estimateTextTokens(call.id, providerId)
      + estimateTextTokens(call.function.name, providerId)
      + estimateTextTokens(call.function.arguments, providerId)
  }
  for (const block of message.thinkingBlocks ?? []) {
    tokens += 8 + estimateTextTokens(
      block.type === "thinking" ? block.thinking : block.data,
      providerId,
    )
  }
  return tokens
}

export function estimateToolDefinitionTokens(
  tool: ToolDefinition,
  providerId: ProviderId = "openai",
): number {
  return 20
    + estimateTextTokens(tool.function.name, providerId)
    + estimateTextTokens(tool.function.description, providerId)
    + estimateUnknownTokens(tool.function.parameters, providerId)
}

export function estimateChatRequestTokens(
  messages: readonly ChatMessage[],
  tools: readonly ToolDefinition[] = [],
  providerId: ProviderId = "openai",
): ChatRequestTokenEstimate {
  let anchorIndex = -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === "assistant" && typeof message.usage?.inputTokens === "number") {
      anchorIndex = index
      break
    }
  }
  const anchoredInputTokens = anchorIndex >= 0
    ? Math.max(0, Math.floor(messages[anchorIndex]!.usage!.inputTokens!))
    : 0
  const estimatedMessages = anchorIndex >= 0 ? messages.slice(anchorIndex) : messages
  const messageTokens = anchoredInputTokens + estimatedMessages.reduce(
    (total, message) => total + estimateChatMessageTokens(message, providerId),
    0,
  )
  const toolTokens = anchorIndex >= 0 ? 0 : tools.reduce(
    (total, tool) => total + estimateToolDefinitionTokens(tool, providerId),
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
  const estimatedInputTokens = estimateChatRequestTokens(
    messages,
    tools,
    config.selectedProvider,
  ).total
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
