import { load } from "@tauri-apps/plugin-store"
import type { Case } from "@/types/case"
import type { LlmConfig } from "@/stores/app-store"

const STORE_NAME = "app-state.json"
const RECENT_CASES_KEY = "recentCases"
const LAST_CASE_KEY = "lastCase"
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

export async function saveLastCase(targetCase: Case): Promise<void> {
  const store = await getStore()
  await store.set(LAST_CASE_KEY, targetCase)
  await addToRecentCases(targetCase)
}

export async function saveRightPanelCollapsed(collapsed: boolean): Promise<void> {
  const store = await getStore()
  await store.set(RIGHT_PANEL_COLLAPSED_KEY, collapsed)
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

export async function loadLlmConfig(): Promise<LlmConfig | null> {
  const store = await getStore()
  return (await store.get<LlmConfig>(LLM_CONFIG_KEY)) ?? null
}

export async function removeFromRecentCases(
  path: string
): Promise<void> {
  const store = await getStore()
  const existing = (await store.get<Case[]>(RECENT_CASES_KEY)) ?? []
  const updated = existing.filter((item) => item.path !== path)
  await store.set(RECENT_CASES_KEY, updated)
}
