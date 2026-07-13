import { openUrl } from "@tauri-apps/plugin-opener"

export function isSafeExternalUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

export async function openExternalUrl(value: string): Promise<boolean> {
  if (!isSafeExternalUrl(value)) {
    return false
  }
  await openUrl(value)
  return true
}
