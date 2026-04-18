export const ZHENGUO_ENDPOINT = "https://api.zhenguo.ai"

export const ZHENGUO_CLAUDE_MODELS = [
  "claude-opus-4-7",
] as const

export const ZHENGUO_OPENAI_MODELS = [
  "gpt-5.4",
] as const

export type ZhenguoChannel = "claude" | "openai"

export function modelsForChannel(channel: ZhenguoChannel): readonly string[] {
  return channel === "claude" ? ZHENGUO_CLAUDE_MODELS : ZHENGUO_OPENAI_MODELS
}

export function defaultModelForChannel(channel: ZhenguoChannel): string {
  return modelsForChannel(channel)[0]
}

export function normalizeZhenguoModel(channel: ZhenguoChannel, model: string): string {
  return modelsForChannel(channel).includes(model) ? model : defaultModelForChannel(channel)
}
