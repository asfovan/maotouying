import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

export async function refreshMembershipEntitlement(): Promise<string | null> {
  await useAuthStore.getState().refreshUser()
  return useWorkflowEntitlementStore.getState().lease?.vipExpiresAt ?? null
}
