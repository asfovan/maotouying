import { useAppStore } from "@/stores/app-store"

function resolveBaseUrl() {
  const { llmConfig } = useAppStore.getState()

  if (llmConfig.provider === "minimax") {
    return "https://api.minimax.io/v1"
  }

  return llmConfig.customEndpoint.trim()
}

export function getLlmConfigForOcr() {
  const { llmConfig } = useAppStore.getState()
  const baseUrl = resolveBaseUrl()

  if (!baseUrl || !llmConfig.model.trim()) {
    return undefined
  }

  return {
    baseUrl,
    apiKey: llmConfig.apiKey,
    model: llmConfig.model,
  }
}

export function useLlmConfigForOcr() {
  const llmConfig = useAppStore((state) => state.llmConfig)

  if (llmConfig.provider === "minimax") {
    return {
      baseUrl: "https://api.minimax.io/v1",
      apiKey: llmConfig.apiKey,
      model: llmConfig.model,
    }
  }

  if (!llmConfig.customEndpoint.trim() || !llmConfig.model.trim()) {
    return undefined
  }

  return {
    baseUrl: llmConfig.customEndpoint.trim(),
    apiKey: llmConfig.apiKey,
    model: llmConfig.model,
  }
}
