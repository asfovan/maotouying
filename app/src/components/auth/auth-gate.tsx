import { ReactNode, useEffect } from "react"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"
import { showToast } from "@/stores/toast-store"

type AuthGateProps = {
  children: ReactNode
}

let hydratePromise: Promise<void> | null = null

export function AuthGate({ children }: AuthGateProps) {
  useEffect(() => {
    if (!hydratePromise) {
      hydratePromise = useAuthStore
        .getState()
        .hydrate()
        .catch((error) => {
          console.error("Failed to hydrate auth session:", error)
          const message = getErrorMessage(error)
          useAuthStore.setState({
            status: "unauthenticated",
            error: message,
          })
          showToast(message, "warning")
        })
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
