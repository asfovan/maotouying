import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import { OCR_API_URL, OCR_MODEL } from "@/lib/zhenguo-models"
import {
  getBaiduOcrBackendId,
  getBaiduOcrCompatibilityBackendId,
  type BaiduOcrMode,
} from "@/lib/ocr-providers"

export interface GlmOcrConfig {
  engine: "glm"
  apiUrl: string
  apiKey: string
  model: string
}

export interface BaiduOcrConfig {
  engine: "baidu"
  apiKey: string
  secretKey: string
  mode: BaiduOcrMode
}

export interface OcrConfig {
  glm?: GlmOcrConfig
  baidu?: BaiduOcrConfig
  acceptedBackends?: string[]
  /** @deprecated 兼容旧调用方；发送 IPC 时会转换为 glm provider。 */
  engine?: "glm"
  /** @deprecated */
  apiUrl?: string
  /** @deprecated */
  apiKey?: string
  /** @deprecated */
  model?: string
}

export interface OcrAvailability {
  engine: "disabled" | "glm" | "baidu" | "glm_baidu"
  config?: OcrConfig
  message?: string
}

export function getOcrCacheExpectation(ocrConfig: OcrConfig | undefined): {
  ocrBackends?: string[]
  ocrModel?: string
} {
  if (ocrConfig?.acceptedBackends?.length) {
    return { ocrBackends: ocrConfig.acceptedBackends }
  }
  const legacyModel = ocrConfig?.glm?.model ?? ocrConfig?.model
  return legacyModel ? { ocrModel: legacyModel } : {}
}

export function getOcrBackendIds(ocrConfig: OcrConfig | undefined): string[] | undefined {
  const expectation = getOcrCacheExpectation(ocrConfig)
  if (expectation.ocrBackends) {
    return expectation.ocrBackends
  }
  return expectation.ocrModel ? [`glm:${expectation.ocrModel}`] : undefined
}

export function getOcrAvailabilityFromConfig(llmConfig: LlmConfig): OcrAvailability {
  const glmApiKey = (llmConfig.apiKeys.glm ?? "").trim()
  const baiduApiKey = llmConfig.baiduOcr.apiKey.trim()
  const baiduSecretKey = llmConfig.baiduOcr.secretKey.trim()
  const baiduComplete = Boolean(baiduApiKey && baiduSecretKey)
  const baiduPartial = Boolean(baiduApiKey || baiduSecretKey) && !baiduComplete
  const apiUrl = llmConfig.ocrApiUrl.trim() || OCR_API_URL
  const model = llmConfig.ocrModel.trim() || OCR_MODEL
  const acceptedBackends = [
    ...(glmApiKey ? [`glm:${model}`] : []),
    ...(baiduComplete ? [
      getBaiduOcrBackendId(llmConfig.baiduOcr.mode),
      getBaiduOcrCompatibilityBackendId(llmConfig.baiduOcr.mode),
    ] : []),
  ].filter((backend): backend is string => Boolean(backend))

  if (!glmApiKey && !baiduComplete) {
    return {
      engine: "disabled",
      message: baiduPartial
        ? "百度 OCR 的 API Key 与 Secret Key 需要同时填写。"
        : "请在 LLM 设置中配置 GLM API Key，或完整填写百度 OCR AK/SK。",
    }
  }

  const glm: GlmOcrConfig | undefined = glmApiKey
    ? {
        engine: "glm",
        apiUrl,
        apiKey: glmApiKey,
        model,
      }
    : undefined
  const baidu: BaiduOcrConfig | undefined = baiduComplete
    ? {
        engine: "baidu",
        apiKey: baiduApiKey,
        secretKey: baiduSecretKey,
        mode: llmConfig.baiduOcr.mode,
      }
    : undefined

  return {
    engine: glm && baidu ? "glm_baidu" : glm ? "glm" : "baidu",
    config: {
      ...(glm ? { glm } : {}),
      ...(baidu ? { baidu } : {}),
      acceptedBackends,
    },
    ...(baiduPartial ? { message: "百度 OCR AK/SK 未填写完整，当前仅使用 GLM-OCR。" } : {}),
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
