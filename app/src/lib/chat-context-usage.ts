import {
  getChatContextBudget,
  getEffectiveInputTokenBudget,
  type ChatContextBudget,
} from "@/lib/llm-context-budget"
import { chatMessagesToLLM, type DisplayMessage } from "@/stores/chat-store"
import type { LlmConfig } from "@/stores/app-store"

export type ChatContextUsageConfig = Pick<
  LlmConfig,
  "selectedProvider" | "selectedModel" | "maxInputContextTokens"
>

/**
 * Budget the chat toolbar indicator reports, derived the same way the send path
 * derives it so the ring never disagrees with what `streamChat` will assert.
 *
 * Tool definitions are deliberately left out. Once the history carries a real
 * usage anchor `estimateChatRequestTokens` drops tool tokens entirely, so the
 * omission only shows up before the first assistant reply lands, and rebuilding
 * the send path's tool list here would mean duplicating capability lookups that
 * are only resolved at send time.
 */
export function deriveChatContextUsage(
  displayMessages: readonly DisplayMessage[],
  config: ChatContextUsageConfig,
): ChatContextBudget {
  const effectiveInputTokens = getEffectiveInputTokenBudget(config)
  const llmMessages = chatMessagesToLLM([...displayMessages], effectiveInputTokens)
  return getChatContextBudget(config, llmMessages)
}
