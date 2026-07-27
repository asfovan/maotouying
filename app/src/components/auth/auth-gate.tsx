import { ReactNode, useEffect, useRef } from "react"
import { AppLoadingScreen } from "@/components/app/app-loading-screen"
import { AuthScreen } from "@/components/auth/auth-screen"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"
import { showToast } from "@/stores/toast-store"
import { setupWorkflowEntitlementLifecycle } from "@/lib/workflow-entitlement-lifecycle"
import { warmWorkflowConfigs } from "@/hooks/use-workflow-configs"
import { useAppStore } from "@/stores/app-store"
import {
  loadCaseMemoryRuntime,
  loadGlobalMemoryRuntime,
  setActiveMemoryAccount,
  setActiveMemoryCase,
} from "@/lib/memory-runtime"

type AuthGateProps = {
  children: ReactNode
}

let hydratePromise: Promise<void> | null = null
const HYDRATE_RETRY_DELAYS_MS = [250, 1_000] as const
export const AUTH_HYDRATION_TIMEOUT_MS = 10_000

export async function withAuthHydrationTimeout(
  promise: Promise<void>,
  timeoutMs = AUTH_HYDRATION_TIMEOUT_MS,
): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error("读取本机登录状态超时，请重新打开应用或重新登录。"))
    }, timeoutMs)
  })

  try {
    await Promise.race([promise, timeout])
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId)
    }
  }
}

async function hydrateAuthSession(): Promise<void> {
  let cancelled = false
  const recovery = (async () => {
    let lastError: unknown
    for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt += 1) {
      if (cancelled) return
      try {
        await useAuthStore.getState().hydrate()
        return
      } catch (error) {
        if (cancelled) return
        lastError = error
        const delayMs = HYDRATE_RETRY_DELAYS_MS[attempt]
        if (delayMs !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
      }
    }
    throw lastError
  })()

  try {
    await withAuthHydrationTimeout(recovery)
  } catch (error) {
    cancelled = true
    throw error
  }
}

export function AuthGate({ children }: AuthGateProps) {
  const hydrated = useAuthStore((state) => state.hydrated)
  const status = useAuthStore((state) => state.status)
  const user = useAuthStore((state) => state.user)
  const preserveWorkbench = useAuthStore((state) => state.preserveWorkbench)
  const sessionTransitioning = useAuthStore((state) => state.sessionTransitioning)
  const hadAuthenticatedWorkbench = useRef(false)
  const authenticated = hydrated && status === "authenticated" && user !== null
  if (authenticated) {
    hadAuthenticatedWorkbench.current = true
  }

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
    return () => {
      unsubscribeAuth()
      unsubscribeCase()
    }
  }, [])

  useEffect(() => {
    if (!hydratePromise) {
      const pending = hydrateAuthSession()
        .catch((error) => {
          console.error("Failed to hydrate auth session:", error)
          const message = getErrorMessage(error)
          const current = useAuthStore.getState()
          useAuthStore.setState({
            generation: current.generation + 1,
            hydrated: true,
            status: "unauthenticated",
            accessToken: null,
            refreshToken: null,
            expiresAt: null,
            user: null,
            profile: null,
            balanceFreshness: "unknown",
            balanceRefreshing: false,
            balanceError: null,
            balanceVerifiedAt: null,
            gateReason: "initial",
            error: message,
            lockedUser: null,
            preserveWorkbench: false,
            sessionTransitioning: false,
            managedKeySyncStatus: "idle",
            managedKeySyncError: null,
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
    if (authenticated) {
      void warmWorkflowConfigs()
    }
  }, [authenticated])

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

  if (!hydrated) {
    return (
      <AppLoadingScreen
        title="正在恢复登录状态"
        description="正在读取本机缓存会话与账号授权。"
      />
    )
  }

  const keepFrozenWorkbench = preserveWorkbench && hadAuthenticatedWorkbench.current
  if (sessionTransitioning && !keepFrozenWorkbench) {
    return (
      <AppLoadingScreen
        title="正在切换登录状态"
        description="正在停止任务并保存本机账号配置。"
      />
    )
  }
  if (!authenticated && !keepFrozenWorkbench) {
    return <AuthScreen />
  }

  return (
    <div className="relative h-screen min-h-0 overflow-hidden">
      <div
        className={authenticated ? "h-full min-h-0" : "pointer-events-none invisible h-full min-h-0"}
        aria-hidden={!authenticated}
        inert={!authenticated ? true : undefined}
      >
        {children}
      </div>
      {!authenticated ? (
        <div className="absolute inset-0 z-50 bg-app-canvas">
          {sessionTransitioning ? (
            <AppLoadingScreen
              title="正在切换登录状态"
              description="正在停止任务并保存本机账号配置。"
            />
          ) : <AuthScreen />}
        </div>
      ) : null}
    </div>
  )
}
