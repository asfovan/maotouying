import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import { OCR_API_URL, OCR_MODEL } from "@/lib/zhenguo-models"

export interface OcrConfig {
  engine: "glm"
  apiUrl: string
  apiKey: string
  model: string
}

export interface OcrAvailability {
  engine: "disabled" | "glm"
  config?: OcrConfig
  message?: string
}

export function getOcrAvailabilityFromConfig(llmConfig: LlmConfig): OcrAvailability {
  const apiKey = (llmConfig.apiKeys.glm ?? "").trim()
  if (!apiKey) {
    return {
      engine: "glm",
      message: "请先在 LLM 设置中填写 GLM API Key。",
    }
  }

  const apiUrl = llmConfig.ocrApiUrl.trim() || OCR_API_URL
  const model = llmConfig.ocrModel.trim() || OCR_MODEL

  return {
    engine: "glm",
    config: {
      engine: "glm",
      apiUrl,
      apiKey,
      model,
    },
  }
}

export function getOcrAvailability() {
  const { llmConfig } = useAppStore.getState()
  return getOcrAvailabilityFromConfig(llmConfig)
}

export function getOcrConfig() {
  return getOcrAvailability().config
}

export function useOcrAvailability() {
  const llmConfig = useAppStore((state) => state.llmConfig)
  return getOcrAvailabilityFromConfig(llmConfig)
}

export function useOcrConfig() {
  return useOcrAvailability().config
}

export function getLlmConfigForOcr() {
  return getOcrConfig()
}

export function useLlmConfigForOcr() {
  return useOcrConfig()
}
