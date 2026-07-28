import { clearPaymentConfigurationCache } from "@/lib/api/payment"
import {
  closeActiveStripePaymentWindow,
  setStripePaymentSessionUser,
} from "@/lib/stripe-payment-session"
import { useAuthStore } from "@/stores/auth-store"

let initialized = false

export function setupStripePaymentAccountLifecycle(): void {
  if (initialized) {
    return
  }
  initialized = true

  const initialState = useAuthStore.getState()
  let previous = accountIdentity(initialState)
  setStripePaymentSessionUser(paymentUserId(initialState))
  useAuthStore.subscribe((state) => {
    const next = accountIdentity(state)
    if (next === previous) {
      return
    }
    previous = next
    setStripePaymentSessionUser(paymentUserId(state))
    clearPaymentConfigurationCache()
    void closeActiveStripePaymentWindow({ clear: true })
  })
}

function paymentUserId(state: ReturnType<typeof useAuthStore.getState>): number | null {
  return state.status === "authenticated" && state.user ? state.user.id : null
}

function accountIdentity(state: ReturnType<typeof useAuthStore.getState>): string {
  return state.status === "authenticated" && state.user
    ? `authenticated:${state.user.id}`
    : `unauthenticated:${state.generation}`
}
