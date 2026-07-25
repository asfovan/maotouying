import type { LlmConfig } from "@/stores/app-store"
import { getAccountBalanceState } from "@/stores/auth-store"
import type { AccountBalanceState } from "@/lib/account-balance"
import { getProvider, getProviderAccessState } from "@/lib/zhenguo-models"

export const INSUFFICIENT_BALANCE_MESSAGE = "榛果API 可用余额不足，请先充值"

export function validateChatLlmConfig(
  config: LlmConfig,
  balanceState: AccountBalanceState = getAccountBalanceState(),
): string | null {
  const provider = getProvider(config.selectedProvider)
  const accessState = getProviderAccessState(
    config.selectedProvider,
    config.apiKeys,
    balanceState,
  )

  if (accessState === "missing-key") {
    return `请先在 LLM 设置中填写 ${provider.label} 的 API Key。`
  }

  if (!config.selectedModel.trim()) {
    return "请先在 LLM 设置中选择模型。"
  }

  if (accessState === "insufficient-balance") {
    return INSUFFICIENT_BALANCE_MESSAGE
  }

  return null
}
