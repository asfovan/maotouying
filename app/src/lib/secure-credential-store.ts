import { invoke } from "@tauri-apps/api/core"

let availabilityPromise: Promise<boolean> | null = null

export async function isSecureCredentialStoreAvailable(): Promise<boolean> {
  if (!availabilityPromise) {
    availabilityPromise = invoke<boolean>("secure_credential_store_available")
      .catch(() => false)
  }
  return availabilityPromise
}

export async function getSecureCredential(key: string): Promise<string | null> {
  if (!(await isSecureCredentialStoreAvailable())) {
    return null
  }
  return invoke<string | null>("get_secure_credential", { key })
}

export async function setSecureCredential(key: string, value: string): Promise<void> {
  if (!(await isSecureCredentialStoreAvailable())) {
    throw new Error("UNSUPPORTED_PLATFORM: secure credential store unavailable")
  }
  await invoke<void>("set_secure_credential", { key, value })
}

export async function deleteSecureCredential(key: string): Promise<void> {
  if (!(await isSecureCredentialStoreAvailable())) {
    return
  }
  await invoke<void>("delete_secure_credential", { key })
}
