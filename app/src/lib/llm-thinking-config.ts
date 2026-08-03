import {
  getModel,
  normalizeModel,
  normalizeModelEffortLevel,
  reasoningControlSupportsEffort,
  reasoningControlSupportsToggle,
  type ProviderId,
} from "@/lib/zhenguo-models"
import type { LlmConfig, ThinkingLevel } from "@/stores/app-store"

type ThinkingConfig = Pick<
  LlmConfig,
  "selectedProvider" | "selectedModel" | "thinkingLevel" | "thinkingLevelsByModel"
>

export function getModelThinkingKey(providerId: ProviderId, model: string): string {
  return `${providerId}:${normalizeModel(providerId, model)}`
}

export function getModelThinkingLevel(config: ThinkingConfig): ThinkingLevel {
  const levels = config.thinkingLevelsByModel
  if (levels) {
    return levels[getModelThinkingKey(config.selectedProvider, config.selectedModel)] ?? "off"
  }
  return config.thinkingLevel
}

export function selectLlmModel(
  config: LlmConfig,
  selectedProvider: ProviderId,
  selectedModel: string,
): LlmConfig {
  const normalizedModel = normalizeModel(selectedProvider, selectedModel)
  const nextConfig: LlmConfig = {
    ...config,
    selectedProvider,
    selectedModel: normalizedModel,
  }
  const reasoningControl = getModel(selectedProvider, normalizedModel).reasoningControl

  return {
    ...nextConfig,
    effortLevel: reasoningControlSupportsEffort(reasoningControl)
      ? normalizeModelEffortLevel(selectedProvider, normalizedModel, config.effortLevel)
      : config.effortLevel,
    thinkingLevel: reasoningControlSupportsToggle(reasoningControl)
      ? getModelThinkingLevel(nextConfig)
      : "off",
  }
}

export function updateSelectedModelThinkingLevel(
  config: LlmConfig,
  thinkingLevel: ThinkingLevel,
): LlmConfig {
  const key = getModelThinkingKey(config.selectedProvider, config.selectedModel)
  return {
    ...config,
    thinkingLevel,
    thinkingLevelsByModel: {
      ...(config.thinkingLevelsByModel ?? {}),
      [key]: thinkingLevel,
    },
  }
}
