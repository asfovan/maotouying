import { useEffect, useMemo, useRef, useState } from "react"
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js"
import { loadStripe, type StripeElementsOptions } from "@stripe/stripe-js"
import { emitTo, listen } from "@tauri-apps/api/event"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { CreditCard, Loader2, LockKeyhole, RefreshCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { closeStripePaymentWindow } from "@/commands/stripe-payment"
import {
  STRIPE_PAYMENT_READY_EVENT,
  STRIPE_PAYMENT_SESSION_EVENT,
  STRIPE_PAYMENT_STATUS_EVENT,
  STRIPE_PAYMENT_WINDOW_LABEL,
  type StripePaymentSession,
} from "@/lib/stripe-payment-session"
import {
  formatStripePaymentError,
  isStripePaymentAwaitingVerification,
  isStripeTestPublishableKey,
} from "@/lib/stripe-payment-error"

type StripePaymentSessionEnvelope = StripePaymentSession & {
  windowInstanceId: string
  windowNonce: string
}

export function StripePaymentWindow() {
  const [windowNonce] = useState(() => crypto.randomUUID())
  const [session, setSession] = useState<StripePaymentSessionEnvelope | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null

    void listen<StripePaymentSessionEnvelope>(STRIPE_PAYMENT_SESSION_EVENT, (event) => {
      if (disposed) {
        return
      }
      const payload = event.payload
      if (!isValidSessionEnvelope(payload, windowNonce)) {
        setLoadError("支付会话校验失败，请关闭窗口后重试")
        return
      }
      setLoadError(null)
      setSession(payload)
    }).then((nextUnlisten) => {
      if (disposed) {
        nextUnlisten()
        return
      }
      unlisten = nextUnlisten
      return emitTo("main", STRIPE_PAYMENT_READY_EVENT, {
        windowLabel: STRIPE_PAYMENT_WINDOW_LABEL,
        windowNonce,
      })
    }).catch(() => {
      if (!disposed) {
        setLoadError("无法连接主窗口，请关闭支付窗口后重试")
      }
    })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [windowNonce])

  const revealKey = session?.sessionId ?? (loadError ? "bootstrap-error" : null)

  useEffect(() => {
    if (!revealKey) {
      return
    }
    let disposed = false
    let secondFrame = 0
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        if (disposed) {
          return
        }
        const paymentWindow = getCurrentWindow()
        void paymentWindow.center()
          .then(() => paymentWindow.show())
          .then(() => paymentWindow.setFocus())
          .catch(() => {
            if (!disposed) {
              setLoadError("支付窗口显示失败，请关闭后重试")
            }
          })
      })
    })

    return () => {
      disposed = true
      window.cancelAnimationFrame(firstFrame)
      if (secondFrame) {
        window.cancelAnimationFrame(secondFrame)
      }
    }
  }, [revealKey])

  const stripePromise = useMemo(
    () => session ? loadStripe(session.publishableKey) : null,
    [session],
  )
  useEffect(() => {
    if (!stripePromise) {
      return
    }
    let disposed = false
    void stripePromise
      .then((stripe) => {
        if (!disposed && !stripe) {
          setLoadError("Stripe 支付组件加载失败，请关闭窗口后重试")
        }
      })
      .catch(() => {
        if (!disposed) {
          setLoadError("Stripe 支付组件加载失败，请关闭窗口后重试")
        }
      })
    return () => {
      disposed = true
    }
  }, [stripePromise])
  const elementsOptions = useMemo<StripeElementsOptions | undefined>(() => {
    if (!session) {
      return undefined
    }
    return {
      clientSecret: session.clientSecret,
      appearance: {
        theme: "stripe",
        variables: {
          borderRadius: "12px",
          colorPrimary: "#566B5F",
          colorText: "#28342E",
          colorBackground: "#FAF9F5",
          fontFamily: "Geist Variable, system-ui, sans-serif",
        },
      },
      loader: "auto",
    }
  }, [session])

  if (loadError) {
    return <WindowMessage title="支付窗口加载失败" description={loadError} session={session} />
  }

  if (!session || !stripePromise || !elementsOptions) {
    return (
      <WindowMessage
        title="正在建立安全支付会话"
        description="订单和支付密钥仅通过本机内存传递，请稍候。"
        loading
        session={null}
      />
    )
  }

  return (
    <main className="min-h-full bg-[#F2F1EC] p-4 sm:p-5">
      <div className="mx-auto flex min-h-[calc(100vh-2rem)] max-w-lg flex-col overflow-hidden rounded-[24px] border border-[#E1DED7] bg-[#FAF9F5] shadow-xl shadow-black/5 sm:min-h-[calc(100vh-2.5rem)]">
        <header
          data-tauri-drag-region
          className="select-none border-b border-[#E7E5DE] px-5 py-4"
        >
          <div data-tauri-drag-region className="flex items-start justify-between gap-4">
            <div data-tauri-drag-region className="flex min-w-0 items-start gap-3">
              <div data-tauri-drag-region className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#E9EEE9] text-[#566B5F]">
                <LockKeyhole data-tauri-drag-region className="size-4" aria-hidden="true" />
              </div>
              <div data-tauri-drag-region className="min-w-0">
                <h1 data-tauri-drag-region className="text-sm font-medium text-foreground">Stripe 安全支付</h1>
                <p data-tauri-drag-region className="mt-1 text-[11px] leading-5 text-muted-foreground">
                  银行卡、Link、支付宝和微信支付以当前订单实际显示为准。
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              tooltip="关闭支付窗口"
              onClick={() => void closePaymentWindow(session)}
            >
              <X className="size-4" />
            </Button>
          </div>

          <div className="mt-4 flex items-end justify-between gap-4 rounded-2xl bg-[#EEEEEA] px-4 py-3">
            <div>
              <div className="text-[10px] text-muted-foreground">本次实付</div>
              <div className="mt-1 text-2xl font-medium tracking-tight tabular-nums">
                {formatCnyAmount(session.payAmount)}
              </div>
            </div>
            <div className="min-w-0 text-right text-[10px] text-muted-foreground">
              <div>订单号</div>
              <div className="mt-1 max-w-44 truncate font-mono">{session.outTradeNo}</div>
            </div>
          </div>
        </header>

        <Elements key={session.sessionId} stripe={stripePromise} options={elementsOptions}>
          <StripeCheckoutForm session={session} />
        </Elements>
      </div>
    </main>
  )
}

function StripeCheckoutForm({ session }: { session: StripePaymentSessionEnvelope }) {
  const stripe = useStripe()
  const elements = useElements()
  const testMode = isStripeTestPublishableKey(session.publishableKey)
  const submitInFlightRef = useRef(false)
  const [ready, setReady] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!stripe || !elements || submitInFlightRef.current || submitted) {
      return
    }

    submitInFlightRef.current = true
    setSubmitting(true)
    setError(null)
    try {
      const result = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: session.returnUrl },
        redirect: "if_required",
      })
      if (result.error) {
        if (isStripePaymentAwaitingVerification(result.error)) {
          setSubmitted(true)
          void emitStatus(session, "submitted").catch(() => {})
          return
        }
        const message = formatStripePaymentError(result.error, { testMode })
        setError(message)
        void emitStatus(session, "error", message).catch(() => {})
        return
      }

      setSubmitted(true)
      void emitStatus(session, "submitted").catch(() => {})
    } catch (caught) {
      const message = formatStripePaymentError(caught, { testMode })
      setError(message)
      void emitStatus(session, "error", message).catch(() => {})
    } finally {
      submitInFlightRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <form className="flex flex-1 flex-col" onSubmit={handleSubmit}>
      <div className="flex-1 overflow-y-auto px-5 py-5">
        {submitted ? (
          <div className="flex min-h-80 flex-col items-center justify-center text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-[#E9EEE9] text-[#566B5F]">
              <RefreshCw className="size-5 animate-spin" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-sm font-medium">支付请求已提交</h2>
            <p className="mt-2 max-w-sm text-xs leading-5 text-muted-foreground">
              猫头鹰主窗口正在通过订单接口核验最终结果。请勿重复付款。
            </p>
          </div>
        ) : (
          <div className="relative min-h-80">
            {!ready && !loadFailed ? (
              <div className="absolute inset-0 z-10 flex min-h-80 flex-col items-center justify-center rounded-2xl bg-[#FAF9F5] text-center">
                <Loader2 className="size-7 animate-spin text-[#566B5F]" aria-hidden="true" />
                <h2 className="mt-4 text-sm font-medium">正在加载支付方式</h2>
                <p className="mt-2 max-w-xs text-xs leading-5 text-muted-foreground">
                  正在安全连接 Stripe，请稍候。
                </p>
              </div>
            ) : null}
            <div className={ready || loadFailed ? undefined : "invisible"}>
              <PaymentElement
                options={{
                  layout: "tabs",
                  paymentMethodOrder: ["card", "link", "alipay", "wechat_pay"],
                  ...(session.customerEmail
                    ? { defaultValues: { billingDetails: { email: session.customerEmail } } }
                    : {}),
                }}
                onReady={() => {
                  setLoadFailed(false)
                  setReady(true)
                }}
                onLoadError={(event) => {
                  setLoadFailed(true)
                  setError(formatStripePaymentError(event.error, { testMode }))
                }}
              />
            </div>
            {error ? (
              <div className="mt-4 break-words rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2.5 text-xs leading-5 text-destructive">
                {error}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <footer className="border-t border-[#E7E5DE] bg-[#F7F6F2] px-5 py-4">
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            disabled={submitting}
            onClick={() => void closePaymentWindow(session)}
          >
            稍后支付
          </Button>
          <Button
            type="submit"
            className="flex-1 bg-[#566B5F] text-white hover:bg-[#495C52]"
            disabled={!ready || !stripe || !elements || submitting || submitted}
          >
            {submitting ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
            {submitting ? "正在确认..." : "确认支付"}
          </Button>
        </div>
        <p className="mt-3 text-center text-[10px] leading-4 text-muted-foreground">
          {testMode
            ? "Stripe 测试模式：不会真实扣款，请使用 Stripe 测试卡。"
            : "Stripe 正式模式：测试卡不可用，提交付款可能产生真实扣款。"}
        </p>
      </footer>
    </form>
  )
}

function WindowMessage({
  title,
  description,
  loading = false,
  session,
}: {
  title: string
  description: string
  loading?: boolean
  session: StripePaymentSessionEnvelope | null
}) {
  return (
    <main
      data-tauri-drag-region
      className="flex min-h-full items-center justify-center bg-[#F2F1EC] p-6"
    >
      <div
        data-tauri-drag-region
        className="w-full max-w-sm select-none rounded-[24px] border border-[#E1DED7] bg-[#FAF9F5] p-6 text-center shadow-xl shadow-black/5"
      >
        <div data-tauri-drag-region className="mx-auto flex size-11 items-center justify-center rounded-full bg-[#E9EEE9] text-[#566B5F]">
          {loading
            ? <Loader2 data-tauri-drag-region className="size-5 animate-spin" />
            : <LockKeyhole data-tauri-drag-region className="size-5" />}
        </div>
        <h1 data-tauri-drag-region className="mt-4 text-sm font-medium">{title}</h1>
        <p data-tauri-drag-region className="mt-2 text-xs leading-5 text-muted-foreground">{description}</p>
        <Button className="mt-5" variant="outline" onClick={() => void closePaymentWindow(session)}>
          关闭窗口
        </Button>
      </div>
    </main>
  )
}

async function emitStatus(
  session: StripePaymentSessionEnvelope,
  status: "submitted" | "error",
  message?: string,
): Promise<void> {
  await emitTo("main", STRIPE_PAYMENT_STATUS_EVENT, {
    sessionId: session.sessionId,
    windowInstanceId: session.windowInstanceId,
    userId: session.userId,
    status,
    ...(message ? { message: sanitizeMessage(message) } : {}),
  })
}

async function closePaymentWindow(session: StripePaymentSessionEnvelope | null): Promise<void> {
  if (session) {
    try {
      await closeStripePaymentWindow({
        sessionId: session.sessionId,
        windowInstanceId: session.windowInstanceId,
        userId: session.userId,
      })
      return
    } catch {
      // The main window may have already closed or replaced this session.
    }
  }

  await getCurrentWindow().close().catch(() => {})
}

function isValidSessionEnvelope(
  session: StripePaymentSessionEnvelope,
  windowNonce: string,
): boolean {
  let safeReturnUrl = false
  try {
    const returnUrl = new URL(session.returnUrl)
    safeReturnUrl = returnUrl.origin === "https://api.zhenguo.ai"
      && returnUrl.pathname === "/payment/result"
  } catch {
    safeReturnUrl = false
  }
  return session.windowNonce === windowNonce
    && session.userId > 0
    && session.orderId > 0
    && /^[A-Za-z0-9_-]{16,128}$/.test(session.sessionId)
    && /^[A-Za-z0-9_-]{16,128}$/.test(session.windowInstanceId)
    && session.publishableKey.startsWith("pk_")
    && session.clientSecret.includes("_secret_")
    && safeReturnUrl
}

function sanitizeMessage(message: string): string {
  return message.includes("_secret_") ? "支付确认失败，请重新打开支付窗口" : message.slice(0, 240)
}

function formatCnyAmount(value: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}
