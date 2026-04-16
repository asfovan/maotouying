import { load } from "@tauri-apps/plugin-store"
import type { Workspace } from "@/types/workspace"
import type { LlmConfig } from "@/stores/app-store"

const STORE_NAME = "app-state.json"
const RECENT_WORKSPACES_KEY = "recentWorkspaces"
const LAST_WORKSPACE_KEY = "lastWorkspace"

async function getStore() {
  return load(STORE_NAME, { autoSave: true })
}

export async function getRecentWorkspaces(): Promise<Workspace[]> {
  const store = await getStore()
  const workspaces = await store.get<Workspace[]>(RECENT_WORKSPACES_KEY)
  return workspaces ?? []
}

export async function getLastWorkspace(): Promise<Workspace | null> {
  const store = await getStore()
  const workspace = await store.get<Workspace>(LAST_WORKSPACE_KEY)
  return workspace ?? null
}

export async function saveLastWorkspace(workspace: Workspace): Promise<void> {
  const store = await getStore()
  await store.set(LAST_WORKSPACE_KEY, workspace)
  await addToRecentWorkspaces(workspace)
}

export async function addToRecentWorkspaces(
  workspace: Workspace
): Promise<void> {
  const store = await getStore()
  const existing = (await store.get<Workspace[]>(RECENT_WORKSPACES_KEY)) ?? []
  const filtered = existing.filter((item) => item.path !== workspace.path)
  const updated = [workspace, ...filtered].slice(0, 10)
  await store.set(RECENT_WORKSPACES_KEY, updated)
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

export async function removeFromRecentWorkspaces(
  path: string
): Promise<void> {
  const store = await getStore()
  const existing = (await store.get<Workspace[]>(RECENT_WORKSPACES_KEY)) ?? []
  const updated = existing.filter((item) => item.path !== path)
  await store.set(RECENT_WORKSPACES_KEY, updated)
}
