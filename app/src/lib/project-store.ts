import { load } from "@tauri-apps/plugin-store"
import type { Case } from "@/types/case"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"
import { defaultModelForChannel, normalizeZhenguoModel } from "@/lib/zhenguo-models"

const STORE_NAME = "app-state.json"
const RECENT_CASES_KEY = "recentCases"
const LAST_CASE_KEY = "lastCase"
const LEFT_PANEL_COLLAPSED_KEY = "leftPanelCollapsed"
const RIGHT_PANEL_COLLAPSED_KEY = "rightPanelCollapsed"

async function getStore() {
  return load(STORE_NAME, { autoSave: true })
}

export async function getRecentCases(): Promise<Case[]> {
  const store = await getStore()
  const cases = await store.get<Case[]>(RECENT_CASES_KEY)
  return cases ?? []
}

export async function getLastCase(): Promise<Case | null> {
  const store = await getStore()
  const savedCase = await store.get<Case>(LAST_CASE_KEY)
  return savedCase ?? null
}

export async function loadRightPanelCollapsed(): Promise<boolean | null> {
  const store = await getStore()
  return (await store.get<boolean>(RIGHT_PANEL_COLLAPSED_KEY)) ?? null
}

export async function loadLeftPanelCollapsed(): Promise<boolean | null> {
  const store = await getStore()
  return (await store.get<boolean>(LEFT_PANEL_COLLAPSED_KEY)) ?? null
}

export async function saveLastCase(targetCase: Case): Promise<void> {
  const store = await getStore()
  await store.set(LAST_CASE_KEY, targetCase)
  await addToRecentCases(targetCase)
}

export async function saveRightPanelCollapsed(collapsed: boolean): Promise<void> {
  const store = await getStore()
  await store.set(RIGHT_PANEL_COLLAPSED_KEY, collapsed)
}

export async function saveLeftPanelCollapsed(collapsed: boolean): Promise<void> {
  const store = await getStore()
  await store.set(LEFT_PANEL_COLLAPSED_KEY, collapsed)
}

export async function addToRecentCases(
  targetCase: Case
): Promise<void> {
  const store = await getStore()
  const existing = (await store.get<Case[]>(RECENT_CASES_KEY)) ?? []
  const filtered = existing.filter((item) => item.path !== targetCase.path)
  const updated = [targetCase, ...filtered].slice(0, 10)
  await store.set(RECENT_CASES_KEY, updated)
}

const LLM_CONFIG_KEY = "llmConfig"

export async function saveLlmConfig(config: LlmConfig): Promise<void> {
  const store = await getStore()
  await store.set(LLM_CONFIG_KEY, config)
}

function normalizeLlmConfig(raw: unknown): LlmConfig | null {
  if (!raw || typeof raw !== "object") return null

  const candidate = raw as Partial<Record<keyof LlmConfig | "provider", unknown>>
  const provider =
    candidate.provider === "custom" ||
    candidate.provider === "minimax" ||
    candidate.provider === "zhenguoai"
      ? candidate.provider
      : DEFAULT_LLM_CONFIG.provider
  const zhenguoChannel = candidate.zhenguoChannel === "openai" ? "openai" : "claude"
  const zhenguoReasoningEffort =
    candidate.zhenguoReasoningEffort === "low" || candidate.zhenguoReasoningEffort === "medium"
      ? candidate.zhenguoReasoningEffort
      : "high"

  const zhenguoModel =
    typeof candidate.zhenguoModel === "string" && candidate.zhenguoModel.trim()
      ? candidate.zhenguoModel
      : defaultModelForChannel(zhenguoChannel)
  const ocrEngine = candidate.ocrEngine === "glm" ? "glm" : "disabled"

  return {
    provider,
    apiKey: typeof candidate.apiKey === "string" ? candidate.apiKey : "",
    model:
      typeof candidate.model === "string" && candidate.model.trim()
        ? candidate.model
        : provider === "custom"
          ? ""
          : DEFAULT_LLM_CONFIG.model,
    customEndpoint:
      typeof candidate.customEndpoint === "string" ? candidate.customEndpoint : "",
    maxContextSize:
      typeof candidate.maxContextSize === "number" && Number.isFinite(candidate.maxContextSize)
        ? candidate.maxContextSize
        : DEFAULT_LLM_CONFIG.maxContextSize,
    zhenguoClaudeApiKey:
      typeof candidate.zhenguoClaudeApiKey === "string" ? candidate.zhenguoClaudeApiKey : "",
    zhenguoOpenaiApiKey:
      typeof candidate.zhenguoOpenaiApiKey === "string" ? candidate.zhenguoOpenaiApiKey : "",
    zhenguoChannel,
    zhenguoModel: normalizeZhenguoModel(zhenguoChannel, zhenguoModel),
    zhenguoReasoningEffort,
    ocrEngine,
    ocrApiUrl:
      typeof candidate.ocrApiUrl === "string" && candidate.ocrApiUrl.trim()
        ? candidate.ocrApiUrl
        : DEFAULT_LLM_CONFIG.ocrApiUrl,
    ocrApiKey: typeof candidate.ocrApiKey === "string" ? candidate.ocrApiKey : "",
    ocrModel:
      typeof candidate.ocrModel === "string" && candidate.ocrModel.trim()
        ? candidate.ocrModel
        : DEFAULT_LLM_CONFIG.ocrModel,
  }
}

export async function loadLlmConfig(): Promise<LlmConfig | null> {
  const store = await getStore()
  return normalizeLlmConfig(await store.get(LLM_CONFIG_KEY))
}

export async function removeFromRecentCases(
  path: string
): Promise<void> {
  const store = await getStore()
  const existing = (await store.get<Case[]>(RECENT_CASES_KEY)) ?? []
  const updated = existing.filter((item) => item.path !== path)
  await store.set(RECENT_CASES_KEY, updated)
}
