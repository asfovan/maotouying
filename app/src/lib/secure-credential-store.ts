import { invoke } from "@tauri-apps/api/core"
import { load, type Store } from "@tauri-apps/plugin-store"

const DEVELOPMENT_STORE_NAME = "development-credentials.json"
const STORAGE_MODE_RETRY_DELAYS_MS = [50, 150] as const

export type CredentialStorageMode = "secure" | "development_local" | "local"

export type DevelopmentCredentialImport = {
  values: Record<string, string>
  failedKeys: string[]
}

let storageModePromise: Promise<CredentialStorageMode> | null = null
let developmentStorePromise: Promise<Store> | null = null

export async function getCredentialStorageMode(): Promise<CredentialStorageMode> {
  if (!storageModePromise) {
    const pending = resolveCredentialStorageMode().catch((error) => {
      if (storageModePromise === pending) {
        storageModePromise = null
      }
      throw error
    })
    storageModePromise = pending
  }
  return storageModePromise
}

async function resolveCredentialStorageMode(): Promise<CredentialStorageMode> {
  let lastError: unknown
  for (let attempt = 0; attempt <= STORAGE_MODE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await invoke<CredentialStorageMode>("credential_storage_mode")
    } catch (error) {
      lastError = error
      const delayMs = STORAGE_MODE_RETRY_DELAYS_MS[attempt]
      if (delayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }
  throw lastError
}

async function getDevelopmentStore(): Promise<Store> {
  if (!developmentStorePromise) {
    developmentStorePromise = load(DEVELOPMENT_STORE_NAME, { defaults: {}, autoSave: true })
      .catch((error) => {
        developmentStorePromise = null
        throw error
      })
  }
  return developmentStorePromise
}

export async function isSecureCredentialStoreAvailable(): Promise<boolean> {
  return (await getCredentialStorageMode()) === "secure"
}

export async function isCredentialStoreAvailable(): Promise<boolean> {
  return (await getCredentialStorageMode()) !== "local"
}

export async function getCredential(key: string): Promise<string | null> {
  const mode = await getCredentialStorageMode()
  if (mode === "development_local") {
    return (await getDevelopmentStore()).get<string>(key).then((value) => value ?? null)
  }
  if (mode !== "secure") {
    return null
  }
  return invoke<string | null>("get_secure_credential", { key })
}

export async function setCredential(key: string, value: string): Promise<void> {
  const mode = await getCredentialStorageMode()
  if (mode === "development_local") {
    const store = await getDevelopmentStore()
    if (value) {
      await store.set(key, value)
    } else {
      await store.delete(key)
    }
    return
  }
  if (mode !== "secure") {
    throw new Error("UNSUPPORTED_PLATFORM: credential store unavailable")
  }
  await invoke<void>("set_secure_credential", { key, value })
}

export async function deleteCredential(key: string): Promise<void> {
  const mode = await getCredentialStorageMode()
  if (mode === "development_local") {
    await (await getDevelopmentStore()).delete(key)
    return
  }
  if (mode !== "secure") {
    return
  }
  await invoke<void>("delete_secure_credential", { key })
}

export async function getDevelopmentCredentialImportMarker(
  markerKey: string,
): Promise<string | null> {
  if ((await getCredentialStorageMode()) !== "development_local") {
    return null
  }
  return (await getDevelopmentStore()).get<string>(markerKey)
    .then((value) => value ?? null)
}

export async function setDevelopmentCredentialImportMarker(
  markerKey: string,
  value: string,
): Promise<void> {
  if ((await getCredentialStorageMode()) !== "development_local") {
    return
  }
  await (await getDevelopmentStore()).set(markerKey, value)
}

export async function importDevelopmentKeychainCredentials(
  keys: readonly string[],
  options: { allowUi: boolean },
): Promise<DevelopmentCredentialImport> {
  if ((await getCredentialStorageMode()) !== "development_local") {
    return { values: {}, failedKeys: [] }
  }

  const imported = await invoke<DevelopmentCredentialImport>(
    "import_development_keychain_credentials",
    { keys, allowUi: options.allowUi },
  )
  const store = await getDevelopmentStore()
  for (const [key, value] of Object.entries(imported.values)) {
    if (value) {
      await store.set(key, value)
    }
  }
  return imported
}
