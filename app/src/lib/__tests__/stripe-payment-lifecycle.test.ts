import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  state: {
    status: "authenticated",
    generation: 1,
    user: { id: 1 },
  },
  subscriber: null as null | ((state: {
    status: string
    generation: number
    user: { id: number } | null
  }) => void),
  clearWindow: vi.fn(),
  clearConfig: vi.fn(),
  setPaymentUser: vi.fn(),
}))

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: Object.assign(
    vi.fn(),
    {
      getState: () => mocks.state,
      subscribe: (subscriber: (state: {
        status: string
        generation: number
        user: { id: number } | null
      }) => void) => {
        mocks.subscriber = subscriber
        return () => { mocks.subscriber = null }
      },
    },
  ),
}))

vi.mock("@/lib/stripe-payment-session", () => ({
  closeActiveStripePaymentWindow: mocks.clearWindow,
  setStripePaymentSessionUser: mocks.setPaymentUser,
}))

vi.mock("@/lib/api/payment", () => ({
  clearPaymentConfigurationCache: mocks.clearConfig,
}))

import { setupStripePaymentAccountLifecycle } from "@/lib/stripe-payment-lifecycle"

describe("Stripe payment account lifecycle", () => {
  it("clears payment configuration and the in-memory session on account switch", () => {
    mocks.clearWindow.mockResolvedValue(undefined)
    setupStripePaymentAccountLifecycle()

    expect(mocks.setPaymentUser).toHaveBeenCalledWith(1)

    mocks.state = {
      status: "authenticated",
      generation: 2,
      user: { id: 2 },
    }
    mocks.subscriber?.(mocks.state)

    expect(mocks.clearConfig).toHaveBeenCalledTimes(1)
    expect(mocks.setPaymentUser).toHaveBeenLastCalledWith(2)
    expect(mocks.clearWindow).toHaveBeenCalledWith({ clear: true })
  })
})
