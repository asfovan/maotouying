import { confirm } from "@tauri-apps/plugin-dialog"
import {
  getCredentialStorageMode,
  getDevelopmentCredentialImportMarker,
  importDevelopmentKeychainCredentials,
  setDevelopmentCredentialImportMarker,
} from "@/lib/secure-credential-store"

export type DevelopmentCredentialMigrationResult =
  | { kind: "not_applicable" | "already_handled" | "skipped" }
  | { kind: "restored"; restoredCount: number; failedCount: number }
  | { kind: "failed"; message: string }

let preparationPromise: Promise<DevelopmentCredentialMigrationResult> | null = null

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

  if (await getDevelopmentCredentialImportMarker()) {
    return { kind: "already_handled" }
  }

  const shouldRestore = await confirm(
    "检测到 macOS 开发版已改用独立的本地凭据存储。是否无提示恢复当前进程已有权限读取的登录状态和 API 配置？\n\n恢复只执行一次；由旧 debug 签名创建、需要系统密码授权的条目会被跳过，不会弹出钥匙串密码框。",
    {
      title: "恢复开发版登录与 API 配置",
      kind: "info",
      okLabel: "恢复",
      cancelLabel: "暂不恢复",
    },
  )

  if (!shouldRestore) {
    await setDevelopmentCredentialImportMarker("skipped")
    return { kind: "skipped" }
  }

  try {
    const imported = await importDevelopmentKeychainCredentials()
    const restoredCount = Object.keys(imported.values).length
    await setDevelopmentCredentialImportMarker(
      imported.failedKeys.length === 0 ? "completed" : "partial",
    )
    return {
      kind: "restored",
      restoredCount,
      failedCount: imported.failedKeys.length,
    }
  } catch (error) {
    await setDevelopmentCredentialImportMarker("failed")
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
