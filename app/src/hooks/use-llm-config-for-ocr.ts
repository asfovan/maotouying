import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"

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
  if (llmConfig.ocrEngine !== "glm") {
    return {
      engine: "disabled",
      message: "当前未启用 OCR 引擎。PDF / DOCX / 图片不会调用 OCR。",
    }
  }

  const apiUrl = llmConfig.ocrApiUrl.trim()
  if (!apiUrl) {
    return {
      engine: "glm",
      message: "请先在设置中填写 GLM-OCR API 地址。",
    }
  }

  const apiKey = llmConfig.ocrApiKey.trim()
  if (!apiKey) {
    return {
      engine: "glm",
      message: "请先在设置中填写 GLM-OCR API Key。",
    }
  }

  const model = llmConfig.ocrModel.trim()
  if (!model) {
    return {
      engine: "glm",
      message: "请先在设置中填写 GLM-OCR 模型名。",
    }
  }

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
