import { load } from "@tauri-apps/plugin-store"
import type { Case } from "@/types/case"
import {
  DEFAULT_LLM_CONFIG,
  EFFORT_LEVELS,
  THINKING_LEVELS,
  type EffortLevel,
  type LlmConfig,
  type ThinkingLevel,
} from "@/stores/app-store"
import {
  ALL_PROVIDER_IDS,
  createEmptyProviderApiKeys,
  getModel,
  isProviderId,
  normalizeModelEffortLevel,
  normalizeProviderApiKeys,
  normalizeModel,
  reasoningControlSupportsToggle,
  type ProviderId,
} from "@/lib/zhenguo-models"
import { getModelThinkingKey } from "@/lib/llm-thinking-config"
import {
  deleteCredential,
  getCredential,
  isCredentialStoreAvailable,
  setCredential,
} from "@/lib/secure-credential-store"
import { normalizeBaiduOcrSettings } from "@/lib/ocr-providers"
import { enqueueWorkspacePersistence } from "@/lib/workspace-persistence-queue"
import {
  normalizePanelLayoutState,
  normalizeWorkspaceCasePath,
} from "@/lib/workspace-session"
import type { PanelLayoutState, WorkspaceSession } from "@/types/workspace"

const STORE_NAME = "app-state.json"
const RECENT_CASES_KEY = "recentCases"
const LAST_CASE_KEY = "lastCase"
const DISMISSED_ANNOUNCEMENT_POPUP_IDS_KEY = "dismissedAnnouncementPopupIds"
const WORKSPACE_SESSIONS_V1_KEY = "workspaceSessionsV1"
const WORKSPACE_SESSIONS_V2_KEY = "workspaceSessionsV2"
const PANEL_LAYOUT_V1_KEY = "panelLayoutV1"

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

export async function saveLastCase(targetCase: Case): Promise<void> {
  const store = await getStore()
  await store.set(LAST_CASE_KEY, targetCase)
  await addToRecentCases(targetCase)
}

function workspaceCaseKey(casePath: string): string {
  return normalizeWorkspaceCasePath(casePath)
}

export async function loadWorkspaceSession(casePath: string): Promise<unknown> {
  const store = await getStore()
  const sessionsV2 = await store.get<Record<string, unknown>>(WORKSPACE_SESSIONS_V2_KEY)
  const savedV2 = sessionsV2?.[workspaceCaseKey(casePath)]
  if (savedV2 !== undefined) {
    return savedV2
  }
  const sessions = await store.get<Record<string, unknown>>(WORKSPACE_SESSIONS_V1_KEY)
  return sessions?.[workspaceCaseKey(casePath)] ?? null
}

async function saveWorkspaceSession(
  casePath: string,
  session: WorkspaceSession,
): Promise<void> {
  const store = await getStore()
  const sessions = (await store.get<Record<string, WorkspaceSession>>(
    WORKSPACE_SESSIONS_V2_KEY,
  )) ?? {}
  await store.set(WORKSPACE_SESSIONS_V2_KEY, {
    ...sessions,
    [workspaceCaseKey(casePath)]: session,
  })
}

export function queueWorkspaceSessionSave(
  casePath: string,
  session: WorkspaceSession,
): Promise<void> {
  return enqueueWorkspacePersistence(() => saveWorkspaceSession(casePath, session))
}

export async function loadPanelLayoutState(): Promise<PanelLayoutState> {
  const store = await getStore()
  const saved = await store.get<unknown>(PANEL_LAYOUT_V1_KEY)
  return normalizePanelLayoutState(saved)
}

async function savePanelLayoutState(state: PanelLayoutState): Promise<void> {
  const store = await getStore()
  await store.set(PANEL_LAYOUT_V1_KEY, normalizePanelLayoutState(state))
}

export function queuePanelLayoutStateSave(state: PanelLayoutState): Promise<void> {
  return enqueueWorkspacePersistence(() => savePanelLayoutState(state))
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

const LEGACY_LLM_CONFIG_KEY = "llmConfig"
const LLM_CONFIG_ACCOUNT_ISOLATION_MARKER = "migration.llmConfig.accountIsolation.v1"

function assertUserId(userId: number): number {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new TypeError("Invalid LLM config user id")
  }
  return userId
}

function llmConfigKey(userId: number): string {
  return `llmConfig.user.${assertUserId(userId)}.v1`
}

function baiduOcrApiKeyCredential(userId: number): string {
  return `user.${assertUserId(userId)}.ocr.baidu.api_key`
}

function baiduOcrSecretKeyCredential(userId: number): string {
  return `user.${assertUserId(userId)}.ocr.baidu.secret_key`
}

function providerCredentialKey(userId: number, providerId: ProviderId): string {
  return `user.${assertUserId(userId)}.llm.api_key.${providerId}`
}

async function ensureLegacyLlmConfigCleared(): Promise<void> {
  const store = await getStore()
  if (await store.get<boolean>(LLM_CONFIG_ACCOUNT_ISOLATION_MARKER)) {
    return
  }

  // Older macOS builds may own these device-level keychain items under a
  // different ACL. Touching them during startup can display an authorization
  // prompt or fail with errSecInvalidOwnerEdit. Account-scoped credentials use
  // different keys, so leaving the encrypted legacy items untouched is safe.
  await store.delete(LEGACY_LLM_CONFIG_KEY)
  await store.set(LLM_CONFIG_ACCOUNT_ISOLATION_MARKER, true)
}

function llmConfigWithoutSecrets(config: LlmConfig) {
  const baiduOcr = normalizeBaiduOcrSettings(config.baiduOcr)
  return {
    maxInputContextTokens: config.maxInputContextTokens,
    selectedProvider: config.selectedProvider,
    selectedModel: config.selectedModel,
    effortLevel: config.effortLevel,
    thinkingLevel: config.thinkingLevel,
    thinkingLevelsByModel: config.thinkingLevelsByModel ?? {},
    ocrApiUrl: config.ocrApiUrl,
    ocrModel: config.ocrModel,
    baiduOcr: {
      mode: baiduOcr.mode,
    },
    webSearchEnabled: config.webSearchEnabled,
  }
}

const llmConfigSaveQueues = new Map<number, Promise<void>>()

export function saveLlmConfig(userId: number, config: LlmConfig): Promise<void> {
  const normalizedUserId = assertUserId(userId)
  return enqueueLlmConfigPersistence(
    normalizedUserId,
    () => persistLlmConfig(normalizedUserId, config),
  )
}

function enqueueLlmConfigPersistence(
  userId: number,
  operation: () => Promise<void>,
): Promise<void> {
  const previous = llmConfigSaveQueues.get(userId) ?? Promise.resolve()
  const pending = previous
    .catch(() => {})
    .then(operation)
  llmConfigSaveQueues.set(userId, pending)
  return pending.finally(() => {
    if (llmConfigSaveQueues.get(userId) === pending) {
      llmConfigSaveQueues.delete(userId)
    }
  })
}

async function persistLlmConfig(userId: number, config: LlmConfig): Promise<void> {
  await ensureLegacyLlmConfigCleared()
  const store = await getStore()
  const configKey = llmConfigKey(userId)
  const apiKeys = normalizeProviderApiKeys(config.apiKeys)
  const baiduOcr = normalizeBaiduOcrSettings(config.baiduOcr)
  if (await isCredentialStoreAvailable()) {
    for (const providerId of ALL_PROVIDER_IDS) {
      const key = apiKeys[providerId].trim()
      if (key) {
        await setCredential(providerCredentialKey(userId, providerId), key)
      } else {
        await deleteCredential(providerCredentialKey(userId, providerId))
      }
    }
    const baiduApiKey = baiduOcr.apiKey.trim()
    const baiduSecretKey = baiduOcr.secretKey.trim()
    if (baiduApiKey) {
      await setCredential(baiduOcrApiKeyCredential(userId), baiduApiKey)
    } else {
      await deleteCredential(baiduOcrApiKeyCredential(userId))
    }
    if (baiduSecretKey) {
      await setCredential(baiduOcrSecretKeyCredential(userId), baiduSecretKey)
    } else {
      await deleteCredential(baiduOcrSecretKeyCredential(userId))
    }
    await store.set(configKey, llmConfigWithoutSecrets(config))
    return
  }

  await store.set(configKey, {
    ...llmConfigWithoutSecrets(config),
    apiKeys,
    baiduOcr,
  })
}

export function clearManagedLlmCredentials(userId: number): Promise<void> {
  const normalizedUserId = assertUserId(userId)
  return enqueueLlmConfigPersistence(normalizedUserId, async () => {
    await ensureLegacyLlmConfigCleared()
    const store = await getStore()
    const configKey = llmConfigKey(normalizedUserId)
    const raw = await store.get<unknown>(configKey)

    if (await isCredentialStoreAvailable()) {
      await deleteCredential(providerCredentialKey(normalizedUserId, "openai"))
      await deleteCredential(providerCredentialKey(normalizedUserId, "anthropic"))
    }

    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("apiKeys" in raw)) {
      return
    }

    const apiKeys = normalizeProviderApiKeys((raw as Record<string, unknown>).apiKeys)
    apiKeys.openai = ""
    apiKeys.anthropic = ""
    await store.set(configKey, {
      ...(raw as Record<string, unknown>),
      apiKeys,
    })
  })
}

function normalizeLlmConfig(raw: unknown): LlmConfig | null {
  if (!raw || typeof raw !== "object") return null

  const candidate = raw as Record<string, unknown>
  const selectedProvider = normalizeSavedProvider(candidate)
  const selectedModel = normalizeModel(selectedProvider, getSavedModel(candidate))
  const legacyThinkingLevel = normalizeThinkingLevel(candidate)
  const hasSavedThinkingLevels = isThinkingLevelsByModel(candidate.thinkingLevelsByModel)
  const thinkingLevelsByModel = normalizeThinkingLevelsByModel(candidate.thinkingLevelsByModel)
  const reasoningControl = getModel(selectedProvider, selectedModel).reasoningControl
  const thinkingKey = getModelThinkingKey(selectedProvider, selectedModel)
  if (!hasSavedThinkingLevels && reasoningControlSupportsToggle(reasoningControl)) {
    thinkingLevelsByModel[thinkingKey] = legacyThinkingLevel
  }

  return {
    apiKeys: normalizeProviderApiKeys(candidate.apiKeys),
    maxInputContextTokens: normalizeMaxInputContextTokens(candidate),
    selectedProvider,
    selectedModel,
    effortLevel: normalizeModelEffortLevel(
      selectedProvider,
      selectedModel,
      normalizeEffortLevel(candidate),
    ),
    thinkingLevel: reasoningControlSupportsToggle(reasoningControl)
      ? thinkingLevelsByModel[thinkingKey] ?? "off"
      : "off",
    thinkingLevelsByModel,
    ocrApiUrl: DEFAULT_LLM_CONFIG.ocrApiUrl,
    ocrModel: DEFAULT_LLM_CONFIG.ocrModel,
    baiduOcr: normalizeBaiduOcrSettings(candidate.baiduOcr),
    webSearchEnabled: candidate.webSearchEnabled === true,
  }
}

// 1.3.1 之前的默认输入上下文上限。
//
// 调整该值的入口(设置 → 文本模型 → 高级设置)按产品要求隐藏，用户无法自行修改,
// 所以存盘里的这个数值不代表用户的选择,只是一个过期的默认值。1.3.1 把默认值提到
// 1M 时必须一并迁移,否则老用户会永远停在旧上限且没有任何办法调整。
//
// 只迁移恰好等于旧默认值的配置;入口隐藏之前手动设过其他数值的保持原样。
const LEGACY_DEFAULT_MAX_INPUT_CONTEXT_TOKENS = 204_800

function normalizeMaxInputContextTokens(candidate: Record<string, unknown>): number {
  const current = candidate.maxInputContextTokens
  if (typeof current === "number" && Number.isFinite(current)) {
    if (Math.floor(current) === LEGACY_DEFAULT_MAX_INPUT_CONTEXT_TOKENS) {
      return DEFAULT_LLM_CONFIG.maxInputContextTokens
    }
    return Math.max(32_768, Math.floor(current))
  }

  // Legacy builds described this value as a character budget, but the default
  // and user-entered values were already sized like context-token ceilings.
  // Preserve the numeric value during migration to avoid unexpectedly shrinking
  // existing users' usable context.
  const legacy = candidate.maxContextSize
  if (typeof legacy === "number" && Number.isFinite(legacy)) {
    return Math.max(32_768, Math.floor(legacy))
  }

  return DEFAULT_LLM_CONFIG.maxInputContextTokens
}

function isThinkingLevelsByModel(value: unknown): value is Record<string, ThinkingLevel> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  return Object.values(value).every((level) => (
    typeof level === "string"
    && (THINKING_LEVELS as readonly string[]).includes(level)
  ))
}

function normalizeThinkingLevelsByModel(value: unknown): Record<string, ThinkingLevel> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const normalized: Record<string, ThinkingLevel> = {}
  for (const [key, level] of Object.entries(value)) {
    const separatorIndex = key.indexOf(":")
    const providerId = key.slice(0, separatorIndex)
    const modelId = key.slice(separatorIndex + 1)
    if (
      separatorIndex > 0
      && isProviderId(providerId)
      && modelId.length > 0
      && reasoningControlSupportsToggle(getModel(providerId, modelId).reasoningControl)
      && typeof level === "string"
      && (THINKING_LEVELS as readonly string[]).includes(level)
    ) {
      normalized[key] = level as ThinkingLevel
    }
  }
  return normalized
}

function hasNormalizedThinkingLevelsByModel(value: unknown): boolean {
  if (!isThinkingLevelsByModel(value)) return false
  const normalized = normalizeThinkingLevelsByModel(value)
  const entries = Object.entries(value)
  return entries.length === Object.keys(normalized).length
    && entries.every(([key, level]) => normalized[key] === level)
}

function normalizeEffortLevel(candidate: Record<string, unknown>): EffortLevel {
  const raw = candidate.effortLevel
  if (typeof raw === "string" && (EFFORT_LEVELS as readonly string[]).includes(raw)) {
    return raw as EffortLevel
  }

  // 旧版把 GPT/Claude effort 与普通模型思考开关共存在 thinkingLevel 中。
  if (candidate.thinkingLevel === "high" || candidate.thinkingLevel === "xhigh") {
    return candidate.thinkingLevel
  }

  return DEFAULT_LLM_CONFIG.effortLevel
}

function normalizeThinkingLevel(candidate: Record<string, unknown>): ThinkingLevel {
  const raw = candidate.thinkingLevel
  if (typeof raw === "string") {
    if ((THINKING_LEVELS as readonly string[]).includes(raw)) {
      return raw as ThinkingLevel
    }
    if (raw === "low" || raw === "medium" || raw === "xhigh") {
      return "high"
    }
  }
  if (candidate.thinkingEnabled === true) {
    return "high"
  }
  if (candidate.thinkingEnabled === false) {
    return "off"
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

function needsReasoningConfigMigration(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false
  const candidate = raw as Record<string, unknown>
  return !(
    typeof candidate.effortLevel === "string"
    && (EFFORT_LEVELS as readonly string[]).includes(candidate.effortLevel)
  ) || !(
    typeof candidate.thinkingLevel === "string"
    && (THINKING_LEVELS as readonly string[]).includes(candidate.thinkingLevel)
  ) || !hasNormalizedThinkingLevelsByModel(candidate.thinkingLevelsByModel)
    || "thinkingEnabled" in candidate
}

export async function loadLlmConfig(userId: number): Promise<LlmConfig | null> {
  await ensureLegacyLlmConfigCleared()
  const store = await getStore()
  const configKey = llmConfigKey(userId)
  const raw = await store.get(configKey)
  const normalized = normalizeLlmConfig(raw)
  if (!normalized) {
    return null
  }
  const reasoningConfigNeedsMigration = needsReasoningConfigMigration(raw)
  if (!(await isCredentialStoreAvailable())) {
    if (reasoningConfigNeedsMigration) {
      await store.set(configKey, normalized)
    }
    return normalized
  }

  const legacyKeys = normalizeProviderApiKeys(
    raw && typeof raw === "object"
      ? (raw as Record<string, unknown>).apiKeys
      : undefined,
  )
  const apiKeys = createEmptyProviderApiKeys()
  const legacyBaiduOcr = normalizeBaiduOcrSettings(
    raw && typeof raw === "object"
      ? (raw as Record<string, unknown>).baiduOcr
      : undefined,
  )
  let migratedLegacyKey = false
  for (const providerId of ALL_PROVIDER_IDS) {
    const credentialKey = providerCredentialKey(userId, providerId)
    const secureValue = await getCredential(credentialKey)
    if (secureValue) {
      apiKeys[providerId] = secureValue
      continue
    }
    const legacyValue = legacyKeys[providerId].trim()
    if (legacyValue) {
      await setCredential(credentialKey, legacyValue)
      apiKeys[providerId] = legacyValue
      migratedLegacyKey = true
    }
  }
  const secureBaiduApiKey = await getCredential(baiduOcrApiKeyCredential(userId))
  const secureBaiduSecretKey = await getCredential(baiduOcrSecretKeyCredential(userId))
  const baiduApiKey = secureBaiduApiKey ?? legacyBaiduOcr.apiKey
  const baiduSecretKey = secureBaiduSecretKey ?? legacyBaiduOcr.secretKey
  if (!secureBaiduApiKey && legacyBaiduOcr.apiKey) {
    await setCredential(baiduOcrApiKeyCredential(userId), legacyBaiduOcr.apiKey)
    migratedLegacyKey = true
  }
  if (!secureBaiduSecretKey && legacyBaiduOcr.secretKey) {
    await setCredential(baiduOcrSecretKeyCredential(userId), legacyBaiduOcr.secretKey)
    migratedLegacyKey = true
  }

  if (
    migratedLegacyKey
    || reasoningConfigNeedsMigration
    || (
      raw
      && typeof raw === "object"
      && (
        "apiKeys" in raw
        || (
          "baiduOcr" in raw
          && typeof (raw as Record<string, unknown>).baiduOcr === "object"
          && (raw as Record<string, unknown>).baiduOcr !== null
          && (
            "apiKey" in ((raw as Record<string, unknown>).baiduOcr as Record<string, unknown>)
            || "secretKey" in ((raw as Record<string, unknown>).baiduOcr as Record<string, unknown>)
          )
        )
      )
    )
  ) {
    await store.set(configKey, llmConfigWithoutSecrets(normalized))
  }
  return {
    ...normalized,
    apiKeys,
    baiduOcr: {
      ...normalized.baiduOcr,
      apiKey: baiduApiKey,
      secretKey: baiduSecretKey,
    },
  }
}

export async function removeFromRecentCases(
  path: string
): Promise<void> {
  const store = await getStore()
  const existing = (await store.get<Case[]>(RECENT_CASES_KEY)) ?? []
  const updated = existing.filter((item) => item.path !== path)
  await store.set(RECENT_CASES_KEY, updated)
}
