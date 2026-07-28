import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event"
import {
  closeStripePaymentWindow,
  openStripePaymentWindow,
  type StripePaymentWindowBinding,
} from "@/commands/stripe-payment"

export const STRIPE_PAYMENT_WINDOW_LABEL = "stripe-payment"
export const STRIPE_PAYMENT_READY_EVENT = "stripe-payment-ready"
export const STRIPE_PAYMENT_SESSION_EVENT = "stripe-payment-session"
export const STRIPE_PAYMENT_STATUS_EVENT = "stripe-payment-status"
export const STRIPE_PAYMENT_WINDOW_CLOSED_EVENT = "stripe-payment-window-closed"

export type StripePaymentSession = {
  sessionId: string
  userId: number
  orderId: number
  outTradeNo: string
  publishableKey: string
  clientSecret: string
  amount: number
  payAmount: number
  returnUrl: string
  customerEmail?: string
}

export type StripePaymentSessionInput = Omit<StripePaymentSession, "sessionId">

export type StripePaymentSessionSnapshot = {
  sessionId: string | null
  userId: number | null
  windowInstanceId: string | null
  status: "idle" | "opening" | "ready" | "submitted" | "closed" | "error"
  error: string | null
}

type ActiveStripePaymentSession = {
  session: StripePaymentSession
  binding: StripePaymentWindowBinding
}

type ReadyPayload = {
  windowLabel: string
  windowNonce: string
}

type SessionEnvelope = StripePaymentSession & {
  windowInstanceId: string
  windowNonce: string
}

type StatusPayload = StripePaymentWindowBinding & {
  status: "submitted" | "error"
  message?: string
}

type WindowClosedPayload = StripePaymentWindowBinding

const subscribers = new Set<() => void>()
const unlisteners: UnlistenFn[] = []
let listenersPromise: Promise<void> | null = null
let active: ActiveStripePaymentSession | null = null
let authorizedUserId: number | null = null
let snapshot: StripePaymentSessionSnapshot = {
  sessionId: null,
  userId: null,
  windowInstanceId: null,
  status: "idle",
  error: null,
}

function updateSnapshot(next: Partial<StripePaymentSessionSnapshot>): void {
  snapshot = { ...snapshot, ...next }
  subscribers.forEach((subscriber) => subscriber())
}

function matchesActive(binding: StripePaymentWindowBinding): boolean {
  return active !== null
    && active.binding.sessionId === binding.sessionId
    && active.binding.windowInstanceId === binding.windowInstanceId
    && active.binding.userId === binding.userId
}

async function ensureMainListeners(): Promise<void> {
  if (listenersPromise) {
    return listenersPromise
  }

  listenersPromise = Promise.all([
    listen<ReadyPayload>(STRIPE_PAYMENT_READY_EVENT, async (event) => {
      const current = active
      const payload = event.payload
      if (
        !current
        || payload.windowLabel !== STRIPE_PAYMENT_WINDOW_LABEL
        || !isSafeIdentifier(payload.windowNonce)
      ) {
        return
      }

      const envelope: SessionEnvelope = {
        ...current.session,
        windowInstanceId: current.binding.windowInstanceId,
        windowNonce: payload.windowNonce,
      }
      try {
        await emitTo(STRIPE_PAYMENT_WINDOW_LABEL, STRIPE_PAYMENT_SESSION_EVENT, envelope)
        if (active === current) {
          updateSnapshot({ status: "ready", error: null })
        }
      } catch (error) {
        if (active === current) {
          updateSnapshot({ status: "error", error: toSafeErrorMessage(error) })
        }
      }
    }),
    listen<StatusPayload>(STRIPE_PAYMENT_STATUS_EVENT, (event) => {
      const payload = event.payload
      if (!matchesActive(payload)) {
        return
      }
      updateSnapshot({
        status: payload.status,
        error: payload.status === "error" ? sanitizeChildMessage(payload.message) : null,
      })
    }),
    listen<WindowClosedPayload>(STRIPE_PAYMENT_WINDOW_CLOSED_EVENT, (event) => {
      if (matchesActive(event.payload)) {
        updateSnapshot({ status: "closed", error: null })
      }
    }),
  ]).then((nextUnlisteners) => {
    unlisteners.push(...nextUnlisteners)
  })

  return listenersPromise
}

export async function startStripePaymentSession(
  input: StripePaymentSessionInput,
): Promise<StripePaymentSession> {
  validateSessionInput(input)
  assertCurrentPaymentUser(input.userId)
  await ensureMainListeners()

  const session: StripePaymentSession = {
    ...input,
    sessionId: crypto.randomUUID(),
  }
  const current: ActiveStripePaymentSession = {
    session,
    binding: createBinding(session),
  }
  active = current
  updateSnapshot({
    sessionId: session.sessionId,
    userId: session.userId,
    windowInstanceId: current.binding.windowInstanceId,
    status: "opening",
    error: null,
  })

  const openedBinding = current.binding
  try {
    await openStripePaymentWindow(openedBinding)
    if (active !== current || current.binding !== openedBinding) {
      await closeStripePaymentWindow(openedBinding).catch(() => {})
    }
  } catch (error) {
    if (active === current && current.binding === openedBinding) {
      updateSnapshot({ status: "error", error: toSafeErrorMessage(error) })
    }
  }
  return session
}

export async function reopenStripePaymentSession(sessionId: string): Promise<void> {
  const current = active
  if (!current || current.session.sessionId !== sessionId) {
    throw new Error("支付会话已失效，请重新创建订单")
  }
  assertCurrentPaymentUser(current.session.userId)

  current.binding = createBinding(current.session)
  updateSnapshot({
    windowInstanceId: current.binding.windowInstanceId,
    status: "opening",
    error: null,
  })
  const openedBinding = current.binding
  try {
    await openStripePaymentWindow(openedBinding)
    if (active !== current || current.binding !== openedBinding) {
      await closeStripePaymentWindow(openedBinding).catch(() => {})
    }
  } catch (error) {
    if (active === current && current.binding === openedBinding) {
      updateSnapshot({ status: "error", error: toSafeErrorMessage(error) })
    }
    throw error
  }
}

export async function closeActiveStripePaymentWindow(options: { clear?: boolean } = {}): Promise<void> {
  const current = active
  if (!current) {
    return
  }

  if (options.clear) {
    active = null
    updateSnapshot({
      sessionId: null,
      userId: null,
      windowInstanceId: null,
      status: "idle",
      error: null,
    })
  }

  try {
    await closeStripePaymentWindow(current.binding)
  } catch (error) {
    if (!options.clear && matchesActive(current.binding)) {
      updateSnapshot({ status: "closed", error: toSafeErrorMessage(error) })
    }
  }
}

export function getStripePaymentSessionSnapshot(): StripePaymentSessionSnapshot {
  return snapshot
}

export function subscribeStripePaymentSession(subscriber: () => void): () => void {
  subscribers.add(subscriber)
  return () => subscribers.delete(subscriber)
}

export function getActiveStripePaymentSession(): StripePaymentSession | null {
  return active?.session ?? null
}

export function setStripePaymentSessionUser(userId: number | null): void {
  authorizedUserId = Number.isSafeInteger(userId) && (userId ?? 0) > 0 ? userId : null
}

export async function disposeStripePaymentSessionRuntime(): Promise<void> {
  await closeActiveStripePaymentWindow({ clear: true })
  while (unlisteners.length > 0) {
    unlisteners.pop()?.()
  }
  listenersPromise = null
}

function createBinding(session: StripePaymentSession): StripePaymentWindowBinding {
  return {
    sessionId: session.sessionId,
    windowInstanceId: crypto.randomUUID(),
    userId: session.userId,
  }
}

function validateSessionInput(input: StripePaymentSessionInput): void {
  if (
    !Number.isSafeInteger(input.userId)
    || input.userId <= 0
    || !Number.isSafeInteger(input.orderId)
    || input.orderId <= 0
    || !input.outTradeNo
    || !input.publishableKey.startsWith("pk_")
    || !input.clientSecret.includes("_secret_")
    || !Number.isFinite(input.amount)
    || input.amount <= 0
    || !Number.isFinite(input.payAmount)
    || input.payAmount <= 0
  ) {
    throw new Error("Stripe 支付订单参数不完整")
  }
  const returnUrl = new URL(input.returnUrl)
  if (
    returnUrl.origin !== "https://api.zhenguo.ai"
    || returnUrl.pathname !== "/payment/result"
  ) {
    throw new Error("Stripe 支付返回地址不安全")
  }
}

function assertCurrentPaymentUser(userId: number): void {
  if (authorizedUserId !== userId) {
    throw new Error("支付账号已切换，请返回当前账号重新创建订单")
  }
}

function isSafeIdentifier(value: string): boolean {
  return value.length >= 16
    && value.length <= 128
    && /^[A-Za-z0-9_-]+$/.test(value)
}

function sanitizeChildMessage(value: string | undefined): string {
  if (!value || value.includes("_secret_")) {
    return "支付组件暂时不可用，请重新打开支付窗口"
  }
  return value.slice(0, 240)
}

function toSafeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "")
  return sanitizeChildMessage(message)
}
