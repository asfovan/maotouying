export const AUTH_RUNTIME_CANCEL_MESSAGE = "登录状态已变化，请重新登录后重试"

type AuthenticationRuntimeStopHandler = (message: string) => void

const stopHandlers = new Set<AuthenticationRuntimeStopHandler>()

export function registerAuthenticationRuntimeStopHandler(
  handler: AuthenticationRuntimeStopHandler,
): () => void {
  stopHandlers.add(handler)
  return () => stopHandlers.delete(handler)
}

export function stopAuthenticationRuntime(
  message = AUTH_RUNTIME_CANCEL_MESSAGE,
): void {
  for (const handler of [...stopHandlers]) {
    try {
      handler(message)
    } catch (error) {
      console.error("Failed to stop authenticated runtime:", error)
    }
  }
}
