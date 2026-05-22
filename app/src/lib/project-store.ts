import { load } from "@tauri-apps/plugin-store"
import type { Case } from "@/types/case"
import {
  DEFAULT_LLM_CONFIG,
  THINKING_LEVELS,
  type LlmConfig,
  type ThinkingLevel,
} from "@/stores/app-store"
import {
  isProviderId,
  normalizeProviderApiKeys,
  normalizeModel,
  type ProviderId,
} from "@/lib/zhenguo-models"

const STORE_NAME = "app-state.json"
const RECENT_CASES_KEY = "recentCases"
const LAST_CASE_KEY = "lastCase"
const LEFT_PANEL_COLLAPSED_KEY = "leftPanelCollapsed"
const RIGHT_PANEL_COLLAPSED_KEY = "rightPanelCollapsed"
const DISMISSED_ANNOUNCEMENT_POPUP_IDS_KEY = "dismissedAnnouncementPopupIds"

async function getStore() {
  return load(STORE_NAME, { defaults: {}, autoSave: true })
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

export async function loadDismissedAnnouncementPopupIds(): Promise<number[]> {
  const store = await getStore()
  const raw = await store.get<unknown>(DISMISSED_ANNOUNCEMENT_POPUP_IDS_KEY)
  if (!Array.isArray(raw)) return []
  const ids: number[] = []
  for (const value of raw) {
    if (typeof value === "number" && Number.isFinite(value)) {
      ids.push(value)
    }
  }
  return ids
}

export async function saveDismissedAnnouncementPopupIds(ids: number[]): Promise<void> {
  const store = await getStore()
  await store.set(DISMISSED_ANNOUNCEMENT_POPUP_IDS_KEY, ids)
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
  await store.set(LLM_CONFIG_KEY, {
    apiKeys: normalizeProviderApiKeys(config.apiKeys),
    maxContextSize: config.maxContextSize,
    selectedProvider: config.selectedProvider,
    selectedModel: config.selectedModel,
    thinkingLevel: config.thinkingLevel,
    ocrApiUrl: config.ocrApiUrl,
    ocrModel: config.ocrModel,
    webSearchEnabled: config.webSearchEnabled,
  })
}

function normalizeLlmConfig(raw: unknown): LlmConfig | null {
  if (!raw || typeof raw !== "object") return null

  const candidate = raw as Record<string, unknown>
  const selectedProvider = normalizeSavedProvider(candidate)

  return {
    apiKeys: normalizeProviderApiKeys(candidate.apiKeys),
    maxContextSize:
      typeof candidate.maxContextSize === "number" && Number.isFinite(candidate.maxContextSize)
        ? candidate.maxContextSize
        : DEFAULT_LLM_CONFIG.maxContextSize,
    selectedProvider,
    selectedModel: normalizeModel(selectedProvider, getSavedModel(candidate)),
    thinkingLevel: normalizeThinkingLevel(candidate),
    ocrApiUrl: DEFAULT_LLM_CONFIG.ocrApiUrl,
    ocrModel: DEFAULT_LLM_CONFIG.ocrModel,
    webSearchEnabled: candidate.webSearchEnabled === true,
  }
}

function normalizeThinkingLevel(candidate: Record<string, unknown>): ThinkingLevel {
  const raw = candidate.thinkingLevel
  if (typeof raw === "string") {
    if ((THINKING_LEVELS as readonly string[]).includes(raw)) {
      return raw as ThinkingLevel
    }
    if (raw === "low" || raw === "medium") {
      return "high"
    }
  }
  if (candidate.thinkingEnabled === true) {
    return "high"
  }
  return DEFAULT_LLM_CONFIG.thinkingLevel
}

function normalizeSavedProvider(candidate: Record<string, unknown>): ProviderId {
  if (isProviderId(candidate.selectedProvider)) {
    return candidate.selectedProvider
  }

  if (candidate.provider === "minimax") {
    return "minimax"
  }

  if (candidate.provider === "zhenguoai" && candidate.zhenguoChannel === "openai") {
    return "openai"
  }

  return DEFAULT_LLM_CONFIG.selectedProvider
}

function getSavedModel(candidate: Record<string, unknown>): string {
  if (typeof candidate.selectedModel === "string") {
    return candidate.selectedModel
  }

  if (typeof candidate.zhenguoModel === "string") {
    return candidate.zhenguoModel
  }

  if (typeof candidate.model === "string") {
    return candidate.model
  }

  return DEFAULT_LLM_CONFIG.selectedModel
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
