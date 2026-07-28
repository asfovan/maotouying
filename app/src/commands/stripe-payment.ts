import { invoke } from "@tauri-apps/api/core"

export type StripePaymentWindowBinding = {
  sessionId: string
  windowInstanceId: string
  userId: number
}

export function openStripePaymentWindow(binding: StripePaymentWindowBinding): Promise<void> {
  return invoke("open_stripe_payment_window", binding)
}

export function closeStripePaymentWindow(binding: StripePaymentWindowBinding): Promise<void> {
  return invoke("close_stripe_payment_window", binding)
}
