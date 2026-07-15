import { invoke } from "@tauri-apps/api/core"

export type RuntimePlatform = "macos" | "windows" | "linux" | "unknown"

let runtimePlatformPromise: Promise<RuntimePlatform> | null = null

export function normalizeRuntimePlatform(value: string): RuntimePlatform {
  switch (value.toLowerCase()) {
    case "macos":
    case "windows":
    case "linux":
      return value.toLowerCase() as RuntimePlatform
    default:
      return "unknown"
  }
}

export function shouldEmbedPdfInWebview(platform: RuntimePlatform | null): boolean {
  return platform === "windows" || platform === "linux"
}

export async function getRuntimePlatform(): Promise<RuntimePlatform> {
  if (!runtimePlatformPromise) {
    runtimePlatformPromise = invoke<string>("get_runtime_platform")
      .then(normalizeRuntimePlatform)
      .catch(() => "unknown")
  }
  return runtimePlatformPromise
}
