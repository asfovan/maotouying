import type { LlmConfig } from "@/stores/app-store"
import { UNIFIED_ENDPOINT } from "@/lib/zhenguo-models"

export function isUnifiedLlmEndpoint(endpoint: string): boolean {
  const normalized = endpoint.trim().replace(/\/+$/, "")
  return normalized === UNIFIED_ENDPOINT
}

export function validateChatLlmConfig(config: LlmConfig): string | null {
  if (!isUnifiedLlmEndpoint(config.endpoint)) {
    return "所有 LLM 请求需经 api.zhenguo.ai 中转。"
  }

  if (!config.apiKey.trim()) {
    return "请先在 LLM 设置中填写 API Key。"
  }

  if (!config.selectedModel.trim()) {
    return "请先在 LLM 设置中选择模型。"
  }

  return null
}
