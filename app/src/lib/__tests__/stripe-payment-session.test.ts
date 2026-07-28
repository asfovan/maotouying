import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  emitTo: vi.fn(),
  openWindow: vi.fn(),
  closeWindow: vi.fn(),
}))

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, callback: (event: { payload: unknown }) => void) => {
    mocks.listeners.set(event, callback)
    return () => mocks.listeners.delete(event)
  }),
  emitTo: mocks.emitTo,
}))

vi.mock("@/commands/stripe-payment", () => ({
  openStripePaymentWindow: mocks.openWindow,
  closeStripePaymentWindow: mocks.closeWindow,
}))

import {
  STRIPE_PAYMENT_READY_EVENT,
  STRIPE_PAYMENT_SESSION_EVENT,
  STRIPE_PAYMENT_WINDOW_CLOSED_EVENT,
  disposeStripePaymentSessionRuntime,
  closeActiveStripePaymentWindow,
  getStripePaymentSessionSnapshot,
  reopenStripePaymentSession,
  setStripePaymentSessionUser,
  startStripePaymentSession,
} from "@/lib/stripe-payment-session"

describe("Stripe payment window session", () => {
  beforeEach(() => {
    mocks.emitTo.mockReset().mockResolvedValue(undefined)
    mocks.openWindow.mockReset().mockResolvedValue(undefined)
    mocks.closeWindow.mockReset().mockResolvedValue(undefined)
    setStripePaymentSessionUser(7)
  })

  afterEach(async () => {
    await disposeStripePaymentSessionRuntime()
    setStripePaymentSessionUser(null)
    mocks.listeners.clear()
  })

  it("handshakes without putting the client secret in the open-window command", async () => {
    const session = await startStripePaymentSession(validInput())
    const binding = mocks.openWindow.mock.calls[0]?.[0]

    expect(binding).toMatchObject({ sessionId: session.sessionId, userId: 7 })
    expect(JSON.stringify(binding)).not.toContain("_secret_")

    mocks.listeners.get(STRIPE_PAYMENT_READY_EVENT)?.({
      payload: {
        windowLabel: "stripe-payment",
        windowNonce: "12345678-1234-1234-1234-123456789abc",
      },
    })
    await vi.waitFor(() => {
      expect(mocks.emitTo).toHaveBeenCalledWith(
        "stripe-payment",
        STRIPE_PAYMENT_SESSION_EVENT,
        expect.objectContaining({
          sessionId: session.sessionId,
          userId: 7,
          clientSecret: "pi_test_secret_example",
        }),
      )
    })
    expect(getStripePaymentSessionSnapshot().status).toBe("ready")
  })

  it("reuses the order session but creates a new fixed-window instance when reopened", async () => {
    const session = await startStripePaymentSession(validInput())
    const firstBinding = mocks.openWindow.mock.calls[0]?.[0]
    await reopenStripePaymentSession(session.sessionId)
    const secondBinding = mocks.openWindow.mock.calls[1]?.[0]

    expect(secondBinding.sessionId).toBe(firstBinding.sessionId)
    expect(secondBinding.userId).toBe(firstBinding.userId)
    expect(secondBinding.windowInstanceId).not.toBe(firstBinding.windowInstanceId)
  })

  it("creates a distinct session for a newly created recharge order", async () => {
    const first = await startStripePaymentSession(validInput())
    await closeActiveStripePaymentWindow({ clear: true })
    const second = await startStripePaymentSession({
      ...validInput(),
      orderId: 12,
      outTradeNo: "sub2_12",
      clientSecret: "pi_second_secret_example",
    })

    expect(second.sessionId).not.toBe(first.sessionId)
    expect(second.orderId).toBe(12)
    expect(mocks.openWindow.mock.calls[1]?.[0].sessionId).toBe(second.sessionId)
  })

  it("ignores stale close events from an older window instance", async () => {
    const session = await startStripePaymentSession(validInput())
    const firstBinding = mocks.openWindow.mock.calls[0]?.[0]
    await reopenStripePaymentSession(session.sessionId)
    const currentBinding = mocks.openWindow.mock.calls[1]?.[0]

    mocks.listeners.get(STRIPE_PAYMENT_WINDOW_CLOSED_EVENT)?.({ payload: firstBinding })
    expect(getStripePaymentSessionSnapshot().status).toBe("opening")
    mocks.listeners.get(STRIPE_PAYMENT_WINDOW_CLOSED_EVENT)?.({ payload: currentBinding })
    expect(getStripePaymentSessionSnapshot().status).toBe("closed")
  })

  it("rejects missing publishable keys and client secrets before opening a window", async () => {
    await expect(startStripePaymentSession({
      ...validInput(),
      publishableKey: "",
    })).rejects.toThrow("参数不完整")
    await expect(startStripePaymentSession({
      ...validInput(),
      clientSecret: "",
    })).rejects.toThrow("参数不完整")
    expect(mocks.openWindow).not.toHaveBeenCalled()
  })

  it("closes the bound window and clears all in-memory payment data", async () => {
    await startStripePaymentSession(validInput())
    const binding = mocks.openWindow.mock.calls[0]?.[0]

    await closeActiveStripePaymentWindow({ clear: true })

    expect(mocks.closeWindow).toHaveBeenCalledWith(binding)
    expect(getStripePaymentSessionSnapshot()).toEqual({
      sessionId: null,
      userId: null,
      windowInstanceId: null,
      status: "idle",
      error: null,
    })
  })

  it("closes a window that finishes opening after the account session was cleared", async () => {
    const opening = deferred<void>()
    mocks.openWindow.mockReturnValueOnce(opening.promise)

    const startPromise = startStripePaymentSession(validInput())
    await vi.waitFor(() => expect(mocks.openWindow).toHaveBeenCalledTimes(1))
    const binding = mocks.openWindow.mock.calls[0]?.[0]

    setStripePaymentSessionUser(null)
    await closeActiveStripePaymentWindow({ clear: true })
    opening.resolve()
    await startPromise

    expect(mocks.closeWindow).toHaveBeenCalledTimes(2)
    expect(mocks.closeWindow).toHaveBeenLastCalledWith(binding)
    expect(getStripePaymentSessionSnapshot().status).toBe("idle")
  })
})

function validInput() {
  return {
    userId: 7,
    orderId: 11,
    outTradeNo: "sub2_11",
    publishableKey: "pk_test_example",
    clientSecret: "pi_test_secret_example",
    amount: 50,
    payAmount: 51.5,
    returnUrl: "https://api.zhenguo.ai/payment/result?order_id=11&status=success",
    customerEmail: "lawyer@example.com",
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, resolve, reject }
}
