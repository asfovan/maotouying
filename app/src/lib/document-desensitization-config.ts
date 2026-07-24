import { load } from "@tauri-apps/plugin-store"
import {
  DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  DESENSITIZATION_FIELD_DEFINITIONS,
  type CustomDesensitizationField,
  type DesensitizationFieldId,
  type DocumentDesensitizationConfig,
  type EditableDesensitizationField,
} from "@/lib/document-desensitization-prompts"

const STORE_NAME = "app-state.json"
const CONFIGS_KEY = "documentDesensitizationConfigsV1"
const CONFIGS_VERSION = 1

interface PersistedConfigEntryV1 {
  version: 1
  config: DocumentDesensitizationConfig
}

interface PersistedConfigsV1 {
  version: 1
  users: Record<string, PersistedConfigEntryV1>
}

const FIELD_IDS = new Set<DesensitizationFieldId>(
  DESENSITIZATION_FIELD_DEFINITIONS.map((field) => field.id),
)

function cloneDefaultConfig(): DocumentDesensitizationConfig {
  return {
    selectedFieldIds: [...DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG.selectedFieldIds],
    fieldOverrides: {},
    customFields: [],
  }
}

function normalizeSelectedFieldIds(value: unknown): DesensitizationFieldId[] | null {
  if (!Array.isArray(value)) {
    return null
  }

  return [...new Set(value.filter((item): item is DesensitizationFieldId => (
    typeof item === "string" && FIELD_IDS.has(item as DesensitizationFieldId)
  )))]
}

function normalizeFieldOverrides(
  value: unknown,
): DocumentDesensitizationConfig["fieldOverrides"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {}
  }

  const overrides: Partial<Record<DesensitizationFieldId, EditableDesensitizationField>> = {}
  for (const fieldId of FIELD_IDS) {
    const rawOverride = (value as Record<string, unknown>)[fieldId]
    if (!rawOverride || typeof rawOverride !== "object" || Array.isArray(rawOverride)) {
      continue
    }

    const title = (rawOverride as Record<string, unknown>).title
    const description = (rawOverride as Record<string, unknown>).description
    if (typeof title !== "string" || typeof description !== "string") {
      continue
    }

    overrides[fieldId] = { title, description }
  }
  return overrides
}

function normalizeCustomFields(value: unknown): CustomDesensitizationField[] {
  if (!Array.isArray(value)) {
    return []
  }

  const ids = new Set<string>()
  const fields: CustomDesensitizationField[] = []
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue
    }

    const raw = item as Record<string, unknown>
    const requestedId = typeof raw.id === "string" ? raw.id.trim() : ""
    let id = requestedId || `custom_${index + 1}`
    while (ids.has(id)) {
      id = `${id}_${index + 1}`
    }
    ids.add(id)

    fields.push({
      id,
      title: typeof raw.title === "string" ? raw.title : "",
      description: typeof raw.description === "string" ? raw.description : "",
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    })
  }
  return fields
}

export function normalizeDocumentDesensitizationConfig(
  value: unknown,
): DocumentDesensitizationConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return cloneDefaultConfig()
  }

  const raw = value as Record<string, unknown>
  return {
    selectedFieldIds:
      normalizeSelectedFieldIds(raw.selectedFieldIds)
      ?? cloneDefaultConfig().selectedFieldIds,
    fieldOverrides: normalizeFieldOverrides(raw.fieldOverrides),
    customFields: normalizeCustomFields(raw.customFields),
  }
}

export function snapshotDocumentDesensitizationConfig(
  config: DocumentDesensitizationConfig,
): DocumentDesensitizationConfig {
  return normalizeDocumentDesensitizationConfig(config)
}

function normalizePersistedConfigs(value: unknown): PersistedConfigsV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { version: CONFIGS_VERSION, users: {} }
  }

  const raw = value as Record<string, unknown>
  if (raw.version !== CONFIGS_VERSION || !raw.users || typeof raw.users !== "object" || Array.isArray(raw.users)) {
    return { version: CONFIGS_VERSION, users: {} }
  }

  const users: PersistedConfigsV1["users"] = {}
  for (const [userId, entryValue] of Object.entries(raw.users as Record<string, unknown>)) {
    if (!entryValue || typeof entryValue !== "object" || Array.isArray(entryValue)) {
      continue
    }
    const entry = entryValue as Record<string, unknown>
    if (entry.version !== CONFIGS_VERSION) {
      continue
    }
    users[userId] = {
      version: CONFIGS_VERSION,
      config: normalizeDocumentDesensitizationConfig(entry.config),
    }
  }

  return { version: CONFIGS_VERSION, users }
}

async function getStore() {
  return load(STORE_NAME, { defaults: {}, autoSave: true })
}

export async function loadDocumentDesensitizationConfig(
  userId: number,
): Promise<DocumentDesensitizationConfig> {
  const store = await getStore()
  const persisted = normalizePersistedConfigs(await store.get<unknown>(CONFIGS_KEY))
  return snapshotDocumentDesensitizationConfig(
    persisted.users[String(userId)]?.config ?? DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  )
}

async function saveDocumentDesensitizationConfig(
  userId: number,
  config: DocumentDesensitizationConfig,
): Promise<void> {
  const store = await getStore()
  const persisted = normalizePersistedConfigs(await store.get<unknown>(CONFIGS_KEY))
  await store.set(CONFIGS_KEY, {
    ...persisted,
    users: {
      ...persisted.users,
      [String(userId)]: {
        version: CONFIGS_VERSION,
        config: snapshotDocumentDesensitizationConfig(config),
      },
    },
  } satisfies PersistedConfigsV1)
}

let persistenceTail: Promise<void> = Promise.resolve()

export function queueDocumentDesensitizationConfigSave(
  userId: number,
  config: DocumentDesensitizationConfig,
): Promise<void> {
  const snapshot = snapshotDocumentDesensitizationConfig(config)
  const result = persistenceTail.then(() => saveDocumentDesensitizationConfig(userId, snapshot))
  persistenceTail = result.catch(() => {})
  return result
}

export async function flushDocumentDesensitizationConfigPersistence(): Promise<void> {
  await persistenceTail
}

export function resetDocumentDesensitizationConfigPersistenceForTests(): void {
  persistenceTail = Promise.resolve()
}
