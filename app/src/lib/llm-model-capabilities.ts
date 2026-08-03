import type { LlmConfig } from "@/stores/app-store"
import {
  getModel,
  reasoningControlSupportsToggle,
  type ReasoningControl,
  type WebSearchMode,
} from "@/lib/zhenguo-models"
import { getModelThinkingLevel } from "@/lib/llm-thinking-config"

type ModelCapabilityConfig = Pick<
  LlmConfig,
  "selectedProvider" | "selectedModel" | "thinkingLevel" | "webSearchEnabled"
>

export interface LlmModelCapabilities {
  reasoningControl: ReasoningControl
  thinkingEnabled: boolean
  webSearchEnabled: boolean
  webSearchMode: WebSearchMode
  webSearchSupported: boolean
}

export function getLlmModelCapabilities(
  config: ModelCapabilityConfig,
): LlmModelCapabilities {
  const model = getModel(config.selectedProvider, config.selectedModel)
  const webSearchSupported = model.webSearch !== "unsupported"

  return {
    reasoningControl: model.reasoningControl,
    thinkingEnabled: reasoningControlSupportsToggle(model.reasoningControl)
      ? getModelThinkingLevel(config) !== "off"
      : true,
    webSearchEnabled: webSearchSupported && config.webSearchEnabled,
    webSearchMode: model.webSearch,
    webSearchSupported,
  }
}
