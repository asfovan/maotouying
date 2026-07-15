import { ReactNode, useEffect } from "react"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"
import { showToast } from "@/stores/toast-store"

type AuthGateProps = {
  children: ReactNode
}

let hydratePromise: Promise<void> | null = null
const HYDRATE_RETRY_DELAYS_MS = [250, 1_000] as const

async function hydrateAuthSession(): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await useAuthStore.getState().hydrate()
      return
    } catch (error) {
      lastError = error
      const delayMs = HYDRATE_RETRY_DELAYS_MS[attempt]
      if (delayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }
  throw lastError
}

export function AuthGate({ children }: AuthGateProps) {
  useEffect(() => {
    if (!hydratePromise) {
      const pending = hydrateAuthSession()
        .catch((error) => {
          console.error("Failed to hydrate auth session:", error)
          const message = getErrorMessage(error)
          useAuthStore.setState({
            status: "unauthenticated",
            error: message,
          })
          showToast(message, "warning")
        })
        .finally(() => {
          if (hydratePromise === pending) {
            hydratePromise = null
          }
        })
      hydratePromise = pending
    }
  }, [])

  useEffect(() => {
    const refreshProfileIfAuthenticated = () => {
      if (useAuthStore.getState().status === "authenticated") {
        void useAuthStore.getState().refreshProfile()
      }
    }

    const unsubscribe = useAuthStore.subscribe((state, prevState) => {
      if (prevState.status !== "authenticated" && state.status === "authenticated") {
        refreshProfileIfAuthenticated()
      }
    })
    refreshProfileIfAuthenticated()
    return unsubscribe
  }, [])

  return <>{children}</>
}
