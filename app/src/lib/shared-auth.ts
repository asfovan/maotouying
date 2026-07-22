import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event"

export const SHARED_AUTH_CHANGED_EVENT = "shared:auth-changed"
export const SHARED_AUTH_REFRESH_REQUEST_EVENT = "shared:auth-refresh-request"
const ASSISTANT_WINDOW_LABEL = "assistant"
const MAIN_WINDOW_LABEL = "main"

export function isAssistantWindow(): boolean {
  return typeof window !== "undefined"
    && new URLSearchParams(window.location.search).get("window") === "assistant"
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

export async function notifySharedAuthChanged(): Promise<void> {
  if (!isTauriRuntime() || isAssistantWindow()) {
    return
  }
  await emitTo(ASSISTANT_WINDOW_LABEL, SHARED_AUTH_CHANGED_EVENT).catch(() => {
    // The assistant window is optional and may not exist yet.
  })
}

export function listenForSharedAuthChanged(handler: () => void | Promise<void>): Promise<UnlistenFn> {
  return listen(SHARED_AUTH_CHANGED_EVENT, () => {
    void handler()
  })
}

export function listenForSharedAuthRefreshRequest(
  handler: () => void | Promise<void>,
): Promise<UnlistenFn> {
  return listen(SHARED_AUTH_REFRESH_REQUEST_EVENT, () => {
    void handler()
  })
}

export async function requestMainAuthRefresh(timeoutMs = 15_000): Promise<void> {
  if (!isTauriRuntime() || !isAssistantWindow()) {
    return
  }

  let resolveCompletion!: () => void
  let rejectCompletion!: (error: unknown) => void
  const completion = new Promise<void>((resolve, reject) => {
    resolveCompletion = resolve
    rejectCompletion = reject
  })
  let settled = false
  let unlisten: UnlistenFn | undefined
  let timer: number | undefined

  function settle(error?: unknown) {
    if (settled) return
    settled = true
    if (timer !== undefined) {
      window.clearTimeout(timer)
    }
    unlisten?.()
    if (error === undefined) {
      resolveCompletion()
    } else {
      rejectCompletion(error)
    }
  }

  try {
    unlisten = await listen(SHARED_AUTH_CHANGED_EVENT, () => settle())
    timer = window.setTimeout(() => {
      settle(new Error("主窗口未能及时刷新登录状态"))
    }, timeoutMs)
    await emitTo(MAIN_WINDOW_LABEL, SHARED_AUTH_REFRESH_REQUEST_EVENT)
  } catch (error) {
    settle(error)
  }

  await completion
}
