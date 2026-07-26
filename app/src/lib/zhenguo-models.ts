import type { AccountBalanceState } from "@/lib/account-balance"

export const UNIFIED_ENDPOINT = "https://api.zhenguo.ai"
export const API_BASE_URL = `${UNIFIED_ENDPOINT}/api/v1`

export const OCR_API_URL = "https://open.bigmodel.cn/api/paas/v4/layout_parsing"
export const OCR_MODEL = "glm-ocr"

export type ProviderId = "openai" | "anthropic" | "glm" | "minimax" | "deepseek"
export type TransportKind = "openai-responses" | "anthropic-messages" | "openai-chat"
export type ReasoningControl = "effort" | "toggle"
export type WebSearchMode = "native" | "application" | "unsupported"
export type ProviderApiKeys = Record<ProviderId, string>
export type ProviderAccessState =
  | "available"
  | "balance-pending"
  | "insufficient-balance"
  | "missing-key"

export interface ProviderDef {
  id: ProviderId
  label: string
  transport: TransportKind
  baseUrl: string
  chatPath?: string
  models: readonly ModelDef[]
  defaultModel: string
}

export interface ModelDef {
  id: string
  label: string
  reasoningControl: ReasoningControl
  webSearch: WebSearchMode
}

export const PROVIDERS: readonly ProviderDef[] = [
  {
    id: "openai",
    label: "OpenAI",
    transport: "openai-responses",
    baseUrl: UNIFIED_ENDPOINT,
    models: [
      {
        id: "gpt-5.6-luna",
        label: "gpt-5.6-luna",
        reasoningControl: "effort",
        webSearch: "native",
      },
      {
        id: "gpt-5.6-terra",
        label: "gpt-5.6-terra",
        reasoningControl: "effort",
        webSearch: "native",
      },
      {
        id: "gpt-5.6-sol",
        label: "gpt-5.6-sol",
        reasoningControl: "effort",
        webSearch: "native",
      },
    ],
    defaultModel: "gpt-5.6-luna",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    transport: "anthropic-messages",
    baseUrl: UNIFIED_ENDPOINT,
    models: [
      {
        id: "claude-opus-4-8",
        label: "Opus 4.8",
        reasoningControl: "effort",
        webSearch: "unsupported",
      },
      {
        id: "claude-fable-5",
        label: "Fable 5",
        reasoningControl: "effort",
        webSearch: "unsupported",
      },
    ],
    defaultModel: "claude-opus-4-8",
  },
  {
    id: "glm",
    label: "GLM",
    transport: "openai-chat",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    chatPath: "/chat/completions",
    models: [
      {
        id: "glm-5.1",
        label: "glm-5.1",
        reasoningControl: "toggle",
        webSearch: "application",
      },
      {
        id: "glm-5.2",
        label: "glm-5.2",
        reasoningControl: "toggle",
        webSearch: "application",
      },
    ],
    defaultModel: "glm-5.1",
  },
  {
    id: "minimax",
    label: "MiniMax",
    transport: "openai-chat",
    baseUrl: "https://api.minimax.chat/v1",
    chatPath: "/text/chatcompletion_v2",
    models: [
      {
        id: "MiniMax-M2.7",
        label: "M2.7",
        reasoningControl: "toggle",
        webSearch: "unsupported",
      },
      {
        id: "MiniMax-M3",
        label: "M3",
        reasoningControl: "toggle",
        webSearch: "unsupported",
      },
    ],
    defaultModel: "MiniMax-M2.7",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    transport: "openai-chat",
    baseUrl: "https://api.deepseek.com/v1",
    chatPath: "/chat/completions",
    models: [
      {
        id: "deepseek-v4-pro",
        label: "V4-pro",
        reasoningControl: "toggle",
        webSearch: "unsupported",
      },
      {
        id: "deepseek-v4-flash",
        label: "V4-flash",
        reasoningControl: "toggle",
        webSearch: "unsupported",
      },
    ],
    defaultModel: "deepseek-v4-pro",
  },
]

export const GATED_PROVIDER_IDS: readonly ProviderId[] = ["openai", "anthropic"]

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDERS.some((provider) => provider.id === value)
}

export function getProvider(id: ProviderId): ProviderDef {
  return PROVIDERS.find((provider) => provider.id === id) ?? PROVIDERS[0]
}

export function normalizeModel(providerId: ProviderId, model: string): string {
  const provider = getProvider(providerId)
  return provider.models.some((option) => option.id === model) ? model : provider.defaultModel
}

export function getModel(providerId: ProviderId, model: string): ModelDef {
  const provider = getProvider(providerId)
  const normalizedModel = normalizeModel(providerId, model)
  return provider.models.find((option) => option.id === normalizedModel) ?? provider.models[0]
}

export function getModelLabel(providerId: ProviderId, model: string): string {
  const provider = getProvider(providerId)
  return provider.models.find((option) => option.id === model)?.label ?? normalizeModel(providerId, model)
}

export function createEmptyProviderApiKeys(): ProviderApiKeys {
  return Object.fromEntries(PROVIDERS.map((provider) => [provider.id, ""])) as ProviderApiKeys
}

export function getConfiguredProviders(apiKeys: ProviderApiKeys): ProviderDef[] {
  return PROVIDERS.filter((provider) => (apiKeys[provider.id] ?? "").trim().length > 0)
}

export function getProviderAccessState(
  providerId: ProviderId,
  apiKeys: ProviderApiKeys,
  balanceState: AccountBalanceState,
): ProviderAccessState {
  if (!(apiKeys[providerId] ?? "").trim()) {
    return "missing-key"
  }
  if (!GATED_PROVIDER_IDS.includes(providerId)) {
    return "available"
  }
  if (balanceState.freshness !== "fresh") {
    return "balance-pending"
  }
  return (balanceState.balance ?? 0) > 0 ? "available" : "insufficient-balance"
}

export function normalizeProviderApiKeys(raw: unknown): ProviderApiKeys {
  const result = createEmptyProviderApiKeys()

  if (!raw || typeof raw !== "object") {
    return result
  }

  const candidate = raw as Partial<Record<ProviderId, unknown>>
  for (const provider of PROVIDERS) {
    const value = candidate[provider.id]
    if (typeof value === "string") {
      result[provider.id] = value
    }
  }

  return result
}
