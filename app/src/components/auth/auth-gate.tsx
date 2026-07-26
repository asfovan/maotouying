import { ReactNode, useEffect } from "react"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"
import { showToast } from "@/stores/toast-store"
import { setupWorkflowEntitlementLifecycle } from "@/lib/workflow-entitlement-lifecycle"
import { warmWorkflowConfigs } from "@/hooks/use-workflow-configs"
import { useAppStore } from "@/stores/app-store"
import {
  invalidateMemoryCache,
  loadCaseMemoryRuntime,
  loadGlobalMemoryRuntime,
  setActiveMemoryAccount,
  setActiveMemoryCase,
} from "@/lib/memory-runtime"
import { listenForMemoryChanged } from "@/lib/memory-events"
import { normalizePath } from "@/lib/path-utils"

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
    const syncScope = () => {
      const userId = useAuthStore.getState().user?.id ?? null
      const casePath = useAppStore.getState().currentCase?.path ?? null
      setActiveMemoryAccount(userId)
      setActiveMemoryCase(casePath)
      if (userId !== null) {
        void loadGlobalMemoryRuntime(userId).catch((error) => {
          console.error("Failed to warm global memory:", error)
        })
      }
      if (casePath) {
        void loadCaseMemoryRuntime(casePath).catch((error) => {
          console.error("Failed to warm case memory:", error)
        })
      }
    }
    syncScope()
    const unsubscribeAuth = useAuthStore.subscribe((state, previous) => {
      if (state.user?.id !== previous.user?.id) syncScope()
    })
    const unsubscribeCase = useAppStore.subscribe((state, previous) => {
      if (state.currentCase?.path !== previous.currentCase?.path) syncScope()
    })
    let disposed = false
    let unlisten: (() => void) | undefined
    void listenForMemoryChanged((change) => {
      invalidateMemoryCache(change)
      const currentUserId = useAuthStore.getState().user?.id ?? null
      const currentCasePath = useAppStore.getState().currentCase?.path
      const relevant = change.scope === "global"
        ? change.userId === currentUserId
        : Boolean(currentCasePath && normalizePath(change.casePath) === normalizePath(currentCasePath))
      if (relevant) useAppStore.getState().bumpDataVersion()
    }).then((nextUnlisten) => {
      if (disposed) {
        nextUnlisten()
        return
      }
      unlisten = nextUnlisten
    })
    return () => {
      disposed = true
      unlisten?.()
      unsubscribeAuth()
      unsubscribeCase()
    }
  }, [])

  useEffect(() => {
    void warmWorkflowConfigs()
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
    let disposed = false
    let cleanup: (() => void) | undefined
    void setupWorkflowEntitlementLifecycle().then((nextCleanup) => {
      if (disposed) {
        nextCleanup()
        return
      }
      cleanup = nextCleanup
    })
    return () => {
      disposed = true
      cleanup?.()
    }
  }, [])

  useEffect(() => {
    const refreshProfileIfAuthenticated = () => {
      if (useAuthStore.getState().status === "authenticated") {
        void useAuthStore.getState().refreshProfile({ silent: true })
      }
    }

    const unsubscribe = useAuthStore.subscribe((state, prevState) => {
      if (prevState.status !== "authenticated" && state.status === "authenticated") {
        refreshProfileIfAuthenticated()
      }
    })
    window.addEventListener("online", refreshProfileIfAuthenticated)
    window.addEventListener("focus", refreshProfileIfAuthenticated)
    refreshProfileIfAuthenticated()
    return () => {
      unsubscribe()
      window.removeEventListener("online", refreshProfileIfAuthenticated)
      window.removeEventListener("focus", refreshProfileIfAuthenticated)
    }
  }, [])

  return <>{children}</>
}
