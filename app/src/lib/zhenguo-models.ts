export const UNIFIED_ENDPOINT = "https://api.zhenguo.ai"

export const OCR_API_URL = "https://api.z.ai/api/paas/v4/layout_parsing"
export const OCR_MODEL = "glm-ocr"

export type ProviderId = "glm" | "minimax" | "openai" | "deepseek"

export interface ProviderDef {
  id: ProviderId
  label: string
  models: readonly ModelDef[]
  defaultModel: string
}

export interface ModelDef {
  id: string
  label: string
}

export const PROVIDERS: readonly ProviderDef[] = [
  {
    id: "glm",
    label: "GLM",
    models: [
      { id: "glm-5.1", label: "glm-5.1" },
      { id: "glm-5-turbo", label: "glm-5-turbo" },
    ],
    defaultModel: "glm-5.1",
  },
  {
    id: "minimax",
    label: "MiniMax",
    models: [
      { id: "MiniMax-M2.7", label: "M2.7" },
      { id: "MiniMax-M2.7-highspeed", label: "M2.7-highspeed" },
    ],
    defaultModel: "MiniMax-M2.7",
  },
  {
    id: "openai",
    label: "OpenAI",
    models: [
      { id: "gpt-5.5", label: "gpt-5.5" },
      { id: "gpt-5.4", label: "gpt-5.4" },
    ],
    defaultModel: "gpt-5.5",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    models: [
      { id: "deepseek-v4-pro", label: "V4-pro" },
      { id: "deepseek-v4-flash", label: "V4-flash" },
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

export function getModelLabel(providerId: ProviderId, model: string): string {
  const provider = getProvider(providerId)
  return provider.models.find((option) => option.id === model)?.label ?? normalizeModel(providerId, model)
}
