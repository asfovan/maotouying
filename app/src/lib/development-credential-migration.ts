import { confirm } from "@tauri-apps/plugin-dialog"
import { getAuthUser } from "@/lib/account-store"
import {
  getCredentialStorageMode,
  getDevelopmentCredentialImportMarker,
  importDevelopmentKeychainCredentials,
  setDevelopmentCredentialImportMarker,
} from "@/lib/secure-credential-store"
import { PROVIDERS } from "@/lib/zhenguo-models"

const DEVELOPMENT_IMPORT_MARKER_PREFIX = "migration.keychain.v4"
const HANDLED_IMPORT_MARKERS = new Set(["completed", "partial", "empty", "skipped"])

export type DevelopmentCredentialMigrationResult =
  | { kind: "not_applicable" | "already_handled" | "skipped" }
  | { kind: "restored"; restoredCount: number; failedCount: number }
  | { kind: "failed"; message: string }

let preparationPromise: Promise<DevelopmentCredentialMigrationResult> | null = null

export function developmentCredentialImportKeys(userId: number | null): string[] {
  const keys = ["auth.tokens", "auth.workflow_entitlement"]
  if (!userId) {
    return keys
  }

  for (const provider of PROVIDERS) {
    keys.push(`user.${userId}.llm.api_key.${provider.id}`)
  }
  keys.push(
    `user.${userId}.ocr.baidu.api_key`,
    `user.${userId}.ocr.baidu.secret_key`,
    `user.${userId}.mcp.pkulaw.access_token`,
  )
  return keys
}

function developmentCredentialImportMarkerKey(userId: number | null): string {
  return `${DEVELOPMENT_IMPORT_MARKER_PREFIX}.user.${userId ?? "unknown"}`
}

export function prepareDevelopmentCredentials(): Promise<DevelopmentCredentialMigrationResult> {
  if (!preparationPromise) {
    preparationPromise = prepareDevelopmentCredentialsOnce().catch((error) => ({
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    }))
  }
  return preparationPromise
}

async function prepareDevelopmentCredentialsOnce(): Promise<DevelopmentCredentialMigrationResult> {
  if ((await getCredentialStorageMode()) !== "development_local") {
    return { kind: "not_applicable" }
  }

  const authUser = await getAuthUser()
  const userId = authUser?.id ?? null
  const markerKey = developmentCredentialImportMarkerKey(userId)
  const existingMarker = await getDevelopmentCredentialImportMarker(markerKey)
  if (existingMarker && HANDLED_IMPORT_MARKERS.has(existingMarker)) {
    return { kind: "already_handled" }
  }

  const shouldRestore = await confirm(
    "是否将已安装正式版的当前账户登录状态、模型 API Key、OCR 凭据和北大法宝 Token 复制到独立的开发凭据存储？\n\nmacOS 可能逐项请求钥匙串访问，请选择“始终允许”。复制不会修改正式版凭据，之后开发版登录或退出也不会影响正式版。",
    {
      title: "同步正式版配置到开发版",
      kind: "info",
      okLabel: "同步",
      cancelLabel: "暂不恢复",
    },
  )

  if (!shouldRestore) {
    await setDevelopmentCredentialImportMarker(markerKey, "skipped")
    return { kind: "skipped" }
  }

  try {
    const imported = await importDevelopmentKeychainCredentials(
      developmentCredentialImportKeys(userId),
      { allowUi: true },
    )
    const restoredCount = Object.keys(imported.values).length
    const marker = imported.failedKeys.length > 0
      ? (restoredCount > 0 ? "partial" : "failed")
      : (restoredCount > 0 ? "completed" : "empty")
    await setDevelopmentCredentialImportMarker(
      markerKey,
      marker,
    )
    return {
      kind: "restored",
      restoredCount,
      failedCount: imported.failedKeys.length,
    }
  } catch (error) {
    await setDevelopmentCredentialImportMarker(markerKey, "failed")
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
