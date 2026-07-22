import { create } from "zustand"
import {
  clearWorkflowEntitlement,
  isWorkflowEntitlementExpiring,
  loadWorkflowEntitlement,
  storeWorkflowEntitlement,
  type WorkflowEntitlementVerification,
} from "@/lib/workflow-entitlement"

export type WorkflowEntitlementStatus =
  | "uninitialized"
  | "missing"
  | "valid"
  | "expiring"
  | "expired"
  | "invalid"

type WorkflowEntitlementState = {
  status: WorkflowEntitlementStatus
  lease: WorkflowEntitlementVerification | null
  error: string | null
  refreshError: string | null
  hydrate: (userId: number) => Promise<WorkflowEntitlementVerification | null>
  accept: (token: string, userId: number) => Promise<WorkflowEntitlementVerification>
  clear: () => Promise<void>
  markRefreshError: (message: string | null) => void
  refreshClock: () => void
}

function statusForLease(
  lease: WorkflowEntitlementVerification | null,
): WorkflowEntitlementStatus {
  if (!lease) {
    return "missing"
  }
  if (lease.status === "expired" || lease.expiresAtMs <= Date.now()) {
    return "expired"
  }
  if (isWorkflowEntitlementExpiring(lease)) {
    return "expiring"
  }
  return "valid"
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const useWorkflowEntitlementStore = create<WorkflowEntitlementState>((set, get) => ({
  status: "uninitialized",
  lease: null,
  error: null,
  refreshError: null,

  hydrate: async (userId) => {
    try {
      const lease = await loadWorkflowEntitlement(userId)
      set({
        lease,
        status: statusForLease(lease),
        error: null,
      })
      return lease
    } catch (error) {
      set({
        lease: null,
        status: "invalid",
        error: errorMessage(error),
      })
      return null
    }
  },

  accept: async (token, userId) => {
    const lease = await storeWorkflowEntitlement(token, userId)
    set({
      lease,
      status: statusForLease(lease),
      error: null,
      refreshError: null,
    })
    return lease
  },

  clear: async () => {
    await clearWorkflowEntitlement()
    set({
      status: "missing",
      lease: null,
      error: null,
      refreshError: null,
    })
  },

  markRefreshError: (refreshError) => set({ refreshError }),

  refreshClock: () => {
    const lease = get().lease
    set({ status: statusForLease(lease) })
  },
}))

export const useWorkflowLease = () => useWorkflowEntitlementStore((state) => state.lease)
export const useWorkflowEntitlementStatus = () =>
  useWorkflowEntitlementStore((state) => state.status)
export const useVerifiedIsVip = () =>
  useWorkflowEntitlementStore((state) => (
    state.lease?.status === "valid"
    && state.lease.expiresAtMs > Date.now()
    && state.lease.isVip
  ))
export const useVerifiedVipExpiresAt = () =>
  useWorkflowEntitlementStore((state) => state.lease?.vipExpiresAt ?? null)
