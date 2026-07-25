import { getCurrentWindow } from "@tauri-apps/api/window"
import {
  isAssistantWindow,
  listenForSharedAuthChanged,
  listenForSharedAuthRefreshRequest,
  notifySharedAuthChanged,
} from "@/lib/shared-auth"
import { WORKFLOW_ENTITLEMENT_REFRESH_WINDOW_MS } from "@/lib/workflow-entitlement"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const
const MIN_SUCCESS_REFRESH_DELAY_MS = 60_000
const MISSING_LEASE_REFRESH_DELAY_MS = 60_000

export async function setupWorkflowEntitlementLifecycle(): Promise<() => void> {
  if (isAssistantWindow()) {
    const unlisten = await listenForSharedAuthChanged(async () => {
      await useAuthStore.getState().reloadSharedSession()
    })
    return unlisten
  }

  let refreshTimer: number | null = null
  let expiryTimer: number | null = null
  let retryIndex = 0
  let refreshInflight: Promise<boolean> | null = null
  let disposed = false

  function clearTimers() {
    if (refreshTimer !== null) {
      window.clearTimeout(refreshTimer)
      refreshTimer = null
    }
    if (expiryTimer !== null) {
      window.clearTimeout(expiryTimer)
      expiryTimer = null
    }
  }

  function scheduleExpiryClock() {
    const lease = useWorkflowEntitlementStore.getState().lease
    if (!lease) return

    const expiryDelay = lease.expiresAtMs - Date.now() + 100
    if (expiryDelay <= 0) return

    expiryTimer = window.setTimeout(() => {
      useWorkflowEntitlementStore.getState().refreshClock()
    }, expiryDelay)
  }

  function scheduleFromLease(minimumDelayMs = 0) {
    if (disposed) return
    clearTimers()
    const lease = useWorkflowEntitlementStore.getState().lease
    if (useAuthStore.getState().status !== "authenticated") {
      return
    }
    if (!lease) {
      refreshTimer = window.setTimeout(() => {
        void refreshRemoteLease()
      }, Math.max(minimumDelayMs, MISSING_LEASE_REFRESH_DELAY_MS))
      return
    }

    const now = Date.now()
    const refreshAt = lease.expiresAtMs - WORKFLOW_ENTITLEMENT_REFRESH_WINDOW_MS
    const refreshDelay = Math.max(minimumDelayMs, refreshAt - now, 0)
    refreshTimer = window.setTimeout(() => {
      void refreshRemoteLease()
    }, refreshDelay)
    scheduleExpiryClock()
  }

  function scheduleRetry() {
    const delay = RETRY_DELAYS_MS[Math.min(retryIndex, RETRY_DELAYS_MS.length - 1)]
    retryIndex = Math.min(retryIndex + 1, RETRY_DELAYS_MS.length - 1)
    clearTimers()
    if (disposed || useAuthStore.getState().status !== "authenticated") {
      return
    }
    refreshTimer = window.setTimeout(() => {
      void refreshRemoteLease()
    }, delay)
    scheduleExpiryClock()
  }

  async function refreshRemoteLease(): Promise<boolean> {
    if (disposed) return false
    if (refreshInflight) {
      return refreshInflight
    }
    refreshInflight = (async () => {
      const user = await useAuthStore.getState().refreshUser({ silent: true })
      const entitlementState = useWorkflowEntitlementStore.getState()
      if (
        user
        && entitlementState.refreshError === null
        && (entitlementState.status === "valid" || entitlementState.status === "expiring")
      ) {
        retryIndex = 0
        useWorkflowEntitlementStore.getState().markRefreshError(null)
        scheduleFromLease(MIN_SUCCESS_REFRESH_DELAY_MS)
        return true
      }

      const message = useWorkflowEntitlementStore.getState().refreshError
        ?? "工作流授权刷新失败"
      useWorkflowEntitlementStore.getState().markRefreshError(message)
      scheduleRetry()
      return false
    })().catch((error) => {
      useWorkflowEntitlementStore.getState().markRefreshError(getErrorMessage(error))
      scheduleRetry()
      return false
    }).finally(() => {
      refreshInflight = null
    })
    return refreshInflight
  }

  const unsubscribeEntitlement = useWorkflowEntitlementStore.subscribe((state, previous) => {
    if (state.lease !== previous.lease) {
      if (state.refreshError === null) {
        retryIndex = 0
      }
      scheduleFromLease()
      return
    }
    if (
      state.refreshError
      && state.refreshError !== previous.refreshError
      && refreshInflight === null
      && useAuthStore.getState().status === "authenticated"
    ) {
      scheduleRetry()
    }
  })
  const unsubscribeAuth = useAuthStore.subscribe((state, previous) => {
    if (state.status !== previous.status) {
      if (state.status === "authenticated") {
        scheduleFromLease()
      } else {
        clearTimers()
      }
    }
  })
  const unlistenRefreshRequest = await listenForSharedAuthRefreshRequest(async () => {
    await Promise.all([
      refreshRemoteLease(),
      useAuthStore.getState().refreshProfile({ silent: true, force: true }),
    ])
    await notifySharedAuthChanged()
  })
  const unlistenFocus = await getCurrentWindow().onFocusChanged(({ payload: focused }) => {
    if (!focused || useAuthStore.getState().status !== "authenticated") {
      return
    }
    useWorkflowEntitlementStore.getState().refreshClock()
    const status = useWorkflowEntitlementStore.getState().status
    if (status === "expiring" || status === "expired" || status === "missing" || status === "invalid") {
      void refreshRemoteLease()
    }
  })

  if (useWorkflowEntitlementStore.getState().refreshError) {
    scheduleRetry()
  } else {
    scheduleFromLease()
  }

  return () => {
    disposed = true
    clearTimers()
    unsubscribeEntitlement()
    unsubscribeAuth()
    unlistenRefreshRequest()
    unlistenFocus()
  }
}
