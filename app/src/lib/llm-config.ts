import type { LlmConfig } from "@/stores/app-store"
import { getProvider } from "@/lib/zhenguo-models"

export function validateChatLlmConfig(config: LlmConfig): string | null {
  const provider = getProvider(config.selectedProvider)
  const key = config.apiKeys[config.selectedProvider]?.trim()

  if (!key) {
    return `请先在 LLM 设置中填写 ${provider.label} 的 API Key。`
  }

  if (!config.selectedModel.trim()) {
    return "请先在 LLM 设置中选择模型。"
  }

  return null
}
