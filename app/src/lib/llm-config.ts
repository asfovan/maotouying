import type { LlmConfig } from "@/stores/app-store"

export function validateChatLlmConfig(config: LlmConfig): string | null {
  if (!config.apiKey.trim()) {
    return "请先在 LLM 设置中填写 API Key。"
  }

  if (!config.selectedModel.trim()) {
    return "请先在 LLM 设置中选择模型。"
  }

  return null
}
