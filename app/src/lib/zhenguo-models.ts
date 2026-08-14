import type { AccountBalanceState } from "@/lib/account-balance"

import contractSnapshots from "../../contract-snapshots.json"

export const UNIFIED_ENDPOINT = "https://api.zhenguo.ai"
export const API_BASE_URL = `${UNIFIED_ENDPOINT}/api/v1`

export const OCR_API_URL = contractSnapshots.glmOcr.apiUrl
export const OCR_MODEL = contractSnapshots.glmOcr.model

export type ProviderId = "openai" | "anthropic" | "glm" | "kimi" | "minimax" | "deepseek"
export type TransportKind = "openai-responses" | "anthropic-messages" | "openai-chat"
export type ReasoningControl = "effort" | "toggle"
export type ReasoningEffort = "low" | "high" | "xhigh" | "max"
export type WebSearchMode = "native" | "application" | "unsupported"
export type ProviderCredentialSource = "account-managed" | "user-provided"
export type ProviderApiKeys = Record<ProviderId, string>

export const PROVIDER_CJK_TOKEN_RATIOS: Record<ProviderId, number> = {
  openai: 1,
  anthropic: 1,
  glm: 0.75,
  kimi: 0.75,
  minimax: 0.75,
  deepseek: 0.75,
}
export type ProviderAccessState =
  | "available"
  | "available-cached-syncing"
  | "available-cached-sync-error"
  | "login-required"
  | "managed-key-syncing"
  | "managed-key-missing"
  | "managed-key-error"
  | "user-key-missing"
  | "balance-pending"
  | "insufficient-balance"

export interface ProviderAccessContext {
  authenticated: boolean
  managedKeySyncStatus: "idle" | "syncing" | "available" | "missing" | "error"
}

export interface ProviderDef {
  id: ProviderId
  label: string
  credentialSource: ProviderCredentialSource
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
  effortLevels?: readonly ReasoningEffort[]
  defaultEffortLevel?: ReasoningEffort
  webSearch: WebSearchMode
  maxInputTokens: number
  maxOutputTokens: number
}

export const PROVIDERS: readonly ProviderDef[] = [
  {
    id: "openai",
    label: "OpenAI",
    credentialSource: "account-managed",
    transport: "openai-responses",
    baseUrl: UNIFIED_ENDPOINT,
    models: [
      {
        id: "gpt-5.6-luna",
        label: "gpt-5.6-luna",
        reasoningControl: "effort",
        webSearch: "native",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 32_000,
      },
      {
        id: "gpt-5.6-terra",
        label: "gpt-5.6-terra",
        reasoningControl: "effort",
        webSearch: "native",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 32_000,
      },
      {
        id: "gpt-5.6-sol",
        label: "gpt-5.6-sol",
        reasoningControl: "effort",
        webSearch: "native",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 32_000,
      },
    ],
    defaultModel: "gpt-5.6-luna",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    credentialSource: "account-managed",
    transport: "anthropic-messages",
    baseUrl: UNIFIED_ENDPOINT,
    models: [
      {
        id: "claude-opus-4-8",
        label: "Opus 4.8",
        reasoningControl: "effort",
        webSearch: "unsupported",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 32_000,
      },
      {
        id: "claude-fable-5",
        label: "Fable 5",
        reasoningControl: "effort",
        webSearch: "unsupported",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 32_000,
      },
    ],
    defaultModel: "claude-opus-4-8",
  },
  {
    id: "glm",
    label: "GLM",
    credentialSource: "user-provided",
    transport: "openai-chat",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    chatPath: "/chat/completions",
    models: [
      {
        id: "glm-5.1",
        label: "glm-5.1",
        reasoningControl: "toggle",
        webSearch: "application",
        maxInputTokens: 200_000,
        maxOutputTokens: 32_000,
      },
      {
        id: "glm-5.2",
        label: "glm-5.2",
        reasoningControl: "toggle",
        webSearch: "application",
        maxInputTokens: 200_000,
        maxOutputTokens: 32_000,
      },
    ],
    defaultModel: "glm-5.1",
  },
  {
    id: "kimi",
    label: "KIMI",
    credentialSource: "user-provided",
    transport: "openai-chat",
    baseUrl: "https://api.moonshot.cn/v1",
    chatPath: "/chat/completions",
    models: [
      {
        id: "kimi-k3",
        label: "kimi-k3",
        reasoningControl: "effort",
        effortLevels: ["low", "high", "max"],
        defaultEffortLevel: "max",
        webSearch: "unsupported",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 131_072,
      },
    ],
    defaultModel: "kimi-k3",
  },
  {
    id: "minimax",
    label: "MiniMax",
    credentialSource: "user-provided",
    transport: "openai-chat",
    baseUrl: "https://api.minimax.chat/v1",
    chatPath: "/text/chatcompletion_v2",
    models: [
      {
        id: "MiniMax-M2.7",
        label: "M2.7",
        reasoningControl: "toggle",
        webSearch: "unsupported",
        maxInputTokens: 196_608,
        maxOutputTokens: 32_000,
      },
      {
        id: "MiniMax-M3",
        label: "M3",
        reasoningControl: "toggle",
        webSearch: "unsupported",
        maxInputTokens: 512_000,
        maxOutputTokens: 32_000,
      },
    ],
    defaultModel: "MiniMax-M2.7",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    credentialSource: "user-provided",
    transport: "openai-chat",
    baseUrl: "https://api.deepseek.com/v1",
    chatPath: "/chat/completions",
    models: [
      {
        id: "deepseek-v4-pro",
        label: "V4-pro",
        reasoningControl: "effort",
        effortLevels: ["low", "high", "max"],
        defaultEffortLevel: "high",
        webSearch: "unsupported",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 8_192,
      },
      {
        id: "deepseek-v4-flash",
        label: "V4-flash",
        reasoningControl: "effort",
        effortLevels: ["low", "high", "max"],
        defaultEffortLevel: "high",
        webSearch: "unsupported",
        maxInputTokens: 1_000_000,
        maxOutputTokens: 8_192,
      },
    ],
    defaultModel: "deepseek-v4-pro",
  },
]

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

export function reasoningControlSupportsEffort(control: ReasoningControl): boolean {
  return control === "effort"
}

export function reasoningControlSupportsToggle(control: ReasoningControl): boolean {
  return control === "toggle"
}

const DEFAULT_EFFORT_LEVELS: readonly ReasoningEffort[] = ["high", "xhigh", "max"]

export function getModelEffortLevels(
  providerId: ProviderId,
  model: string,
): readonly ReasoningEffort[] {
  return getModel(providerId, model).effortLevels ?? DEFAULT_EFFORT_LEVELS
}

export function normalizeModelEffortLevel(
  providerId: ProviderId,
  model: string,
  effortLevel: ReasoningEffort,
): ReasoningEffort {
  const modelDef = getModel(providerId, model)
  const levels = getModelEffortLevels(providerId, model)
  if (levels.includes(effortLevel)) {
    return effortLevel
  }
  return modelDef.defaultEffortLevel ?? levels[0] ?? "high"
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
  context: ProviderAccessContext = {
    authenticated: true,
    managedKeySyncStatus: "available",
  },
): ProviderAccessState {
  if (!context.authenticated) {
    return "login-required"
  }
  const provider = getProvider(providerId)
  const hasKey = Boolean((apiKeys[providerId] ?? "").trim())
  if (provider.credentialSource === "user-provided") {
    return hasKey ? "available" : "user-key-missing"
  }
  if (context.managedKeySyncStatus === "missing") {
    return "managed-key-missing"
  }
  if (!hasKey) {
    if (context.managedKeySyncStatus === "available") return "managed-key-missing"
    if (context.managedKeySyncStatus === "error") return "managed-key-error"
    return "managed-key-syncing"
  }
  if (balanceState.freshness !== "fresh") {
    return "balance-pending"
  }
  if ((balanceState.balance ?? 0) <= 0) {
    return "insufficient-balance"
  }
  if (context.managedKeySyncStatus === "error") return "available-cached-sync-error"
  if (
    context.managedKeySyncStatus === "idle"
    || context.managedKeySyncStatus === "syncing"
  ) return "available-cached-syncing"
  return "available"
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
