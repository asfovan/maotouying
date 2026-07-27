import type { LlmConfig } from "@/stores/app-store"
import { getAccountBalanceState, useAuthStore } from "@/stores/auth-store"
import type { AccountBalanceState } from "@/lib/account-balance"
import {
  getProvider,
  getProviderAccessState,
  type ProviderAccessContext,
} from "@/lib/zhenguo-models"

export const INSUFFICIENT_BALANCE_MESSAGE = "榛果API 可用余额不足，请先充值"

export function validateChatLlmConfig(
  config: LlmConfig,
  balanceState: AccountBalanceState = getAccountBalanceState(),
  accessContext?: ProviderAccessContext,
): string | null {
  const provider = getProvider(config.selectedProvider)
  const auth = useAuthStore.getState()
  const accessState = getProviderAccessState(
    config.selectedProvider,
    config.apiKeys,
    balanceState,
    accessContext ?? {
      authenticated: auth.status === "authenticated" && auth.user !== null,
      managedKeySyncStatus: auth.managedKeySyncStatus,
    },
  )

  if (accessState === "login-required") {
    return "请先登录后使用模型。"
  }
  if (accessState === "managed-key-syncing") {
    return "正在同步当前账号的榛果API Key，请稍后重试。"
  }
  if (accessState === "managed-key-missing") {
    return "当前账号没有可用的榛果API Key，请前往账户页处理，或切换到已配置的第三方模型。"
  }
  if (accessState === "managed-key-error") {
    return "榛果API Key 同步失败，请重试同步，或切换到已配置的第三方模型。"
  }
  if (accessState === "user-key-missing") {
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
