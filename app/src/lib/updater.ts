import { getVersion } from "@tauri-apps/api/app"
import { relaunch } from "@tauri-apps/plugin-process"
import { check, type Update } from "@tauri-apps/plugin-updater"
import { isBelowMinVersion } from "@/lib/version-compare"

export interface UpdateMeta {
  mandatory: boolean
  minVersion: string | null
  mandatoryActive: boolean
}

export interface AvailableUpdate {
  update: Update
  meta: UpdateMeta
}

export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  const update = await check()
  if (!update) {
    return null
  }

  return {
    update,
    meta: await extractMeta(update),
  }
}

export async function downloadAndInstall(
  available: AvailableUpdate,
  onProgress?: (downloaded: number, contentLength: number) => void,
): Promise<void> {
  let downloaded = 0
  let contentLength = 0

  await available.update.downloadAndInstall((event) => {
    switch (event.event) {
      case "Started":
        contentLength = event.data.contentLength ?? 0
        downloaded = 0
        onProgress?.(downloaded, contentLength)
        break
      case "Progress":
        downloaded += event.data.chunkLength
        onProgress?.(downloaded, contentLength)
        break
      case "Finished":
        onProgress?.(contentLength || downloaded, contentLength || downloaded)
        break
    }
  })

  await relaunch()
}

export async function currentAppVersion(): Promise<string> {
  return getVersion()
}

async function extractMeta(update: Update): Promise<UpdateMeta> {
  const raw = readRawJson(update)
  const mandatory = raw?.mandatory === true
  const minVersion = typeof raw?.min_version === "string" ? raw.min_version : null
  let mandatoryActive = mandatory

  if (mandatory && minVersion) {
    try {
      const currentVersion = await getVersion()
      mandatoryActive = isBelowMinVersion(currentVersion, minVersion)
    } catch {
      mandatoryActive = mandatory
    }
  }

  return { mandatory, minVersion, mandatoryActive }
}

function readRawJson(update: Update): Record<string, unknown> | null {
  const candidate = (update as unknown as { rawJson?: unknown }).rawJson

  if (candidate && typeof candidate === "object") {
    return candidate as Record<string, unknown>
  }

  return null
}
