import type { LlmConfig } from "@/stores/app-store"
import { normalizeZhenguoModel } from "@/lib/zhenguo-models"

export function getEffectiveZhenguoModel(config: LlmConfig): string {
  return normalizeZhenguoModel(config.zhenguoChannel, config.zhenguoModel)
}

export function validateChatLlmConfig(config: LlmConfig): string | null {
  switch (config.provider) {
    case "minimax":
      if (!config.apiKey.trim()) {
        return "请先在 LLM 设置中填写 MiniMax API 密钥。"
      }
      if (!config.model.trim()) {
        return "请先在 LLM 设置中填写 MiniMax 模型名称。"
      }
      return null

    case "custom":
      if (!config.customEndpoint.trim()) {
        return "请先在 LLM 设置中填写自定义接口地址。"
      }
      if (!config.model.trim()) {
        return "请先在 LLM 设置中填写自定义模型名称。"
      }
      return null

    case "zhenguoai": {
      const activeKey =
        config.zhenguoChannel === "openai"
          ? config.zhenguoOpenaiApiKey.trim()
          : config.zhenguoClaudeApiKey.trim()

      if (!activeKey) {
        return config.zhenguoChannel === "openai"
          ? "请先在 LLM 设置中填写榛果AI 的 OpenAI API Key。"
          : "请先在 LLM 设置中填写榛果AI 的 Claude API Key。"
      }

      return null
    }

    default: {
      const exhaustive: never = config.provider
      return `未知的 LLM 提供商：${String(exhaustive)}`
    }
  }
}
