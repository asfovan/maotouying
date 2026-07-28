import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { formatCurrency } from "@/components/account/format"
import {
  hasRechargeDialogContent,
} from "@/components/account/dialogs/recharge-dialog-state"
import * as paymentApi from "@/lib/api/payment"
import { ApiError } from "@/lib/api-client"
import {
  buildStripeConfirmationReturnUrl,
  buildStripeOrderRequest,
  isPaidStatus,
  isTerminalFailureStatus,
  validateStripePaymentAmount,
} from "@/lib/api/payment"
import {
  closeActiveStripePaymentWindow,
  getStripePaymentSessionSnapshot,
  reopenStripePaymentSession,
  startStripePaymentSession,
  subscribeStripePaymentSession,
} from "@/lib/stripe-payment-session"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type {
  CreateOrderResponse,
  StripePaymentConfiguration,
} from "@/lib/api/payment"

type RechargeFlowState =
  | { stage: "creating"; order: null; sessionId: null }
  | { stage: "waiting"; order: CreateOrderResponse; sessionId: string | null }
  | { stage: "success"; order: CreateOrderResponse; sessionId: null }
  | { stage: "timeout"; order: CreateOrderResponse | null; sessionId: null }

interface RechargeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: (order: CreateOrderResponse) => void | Promise<void>
  amount: number | null
  paymentConfig: StripePaymentConfiguration | null
}

const ORDER_REFRESH_INTERVAL_MS = 3000
const COUNTDOWN_INTERVAL_MS = 1000
const SUCCESS_CLOSE_DELAY_MS = 1800

export function RechargeDialog({
  open,
  onOpenChange,
  onSuccess,
  amount,
  paymentConfig,
}: RechargeDialogProps) {
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const userEmail = useAuthStore((state) => state.user?.email.trim() ?? "")
  const windowState = useSyncExternalStore(
    subscribeStripePaymentSession,
    getStripePaymentSessionSnapshot,
    getStripePaymentSessionSnapshot,
  )
  const [flow, setFlow] = useState<RechargeFlowState>({
    stage: "creating",
    order: null,
    sessionId: null,
  })
  const [remainingMs, setRemainingMs] = useState(0)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const pollInflightRef = useRef(false)
  const startedRef = useRef(false)
  const attemptActiveRef = useRef(true)
  const successTimerRef = useRef<number | null>(null)
  const { stage, order, sessionId } = flow

  const refreshCurrentOrder = useCallback(async (manual = false) => {
    if (!order || pollInflightRef.current) {
      return
    }
    if (Date.now() >= new Date(order.expires_at).getTime()) {
      await closeActiveStripePaymentWindow({ clear: true })
      if (attemptActiveRef.current) {
        setFlow({ stage: "timeout", order, sessionId: null })
      }
      return
    }

    pollInflightRef.current = true
    try {
      const result = await paymentApi.getOrder(order.order_id)
      if (isPaidStatus(result.status)) {
        await closeActiveStripePaymentWindow({ clear: true })
        if (attemptActiveRef.current) {
          setFlow({ stage: "success", order, sessionId: null })
        }
      } else if (isTerminalFailureStatus(result.status)) {
        await closeActiveStripePaymentWindow({ clear: true })
        if (attemptActiveRef.current) {
          setFlow({ stage: "timeout", order, sessionId: null })
        }
      } else if (manual) {
        showToast("支付状态尚未更新，请完成支付后再刷新", "warning")
      }
    } catch (error) {
      if (manual) {
        showErrorToast(error)
      }
    } finally {
      pollInflightRef.current = false
    }
  }, [order])

  useEffect(() => {
    if (!open || stage !== "waiting" || !order) {
      return
    }
    const expiresAt = new Date(order.expires_at).getTime()
    const updateRemaining = () => setRemainingMs(Math.max(0, expiresAt - Date.now()))
    updateRemaining()
    const countdown = window.setInterval(updateRemaining, COUNTDOWN_INTERVAL_MS)
    const polling = window.setInterval(() => void refreshCurrentOrder(), ORDER_REFRESH_INTERVAL_MS)
    return () => {
      window.clearInterval(countdown)
      window.clearInterval(polling)
    }
  }, [open, order, refreshCurrentOrder, stage])

  useEffect(() => {
    if (!open || stage !== "success" || !order) {
      return
    }
    successTimerRef.current = window.setTimeout(() => {
      void Promise.resolve(onSuccess(order))
        .catch(showErrorToast)
        .finally(() => onOpenChange(false))
    }, SUCCESS_CLOSE_DELAY_MS)
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current)
      }
    }
  }, [onOpenChange, onSuccess, open, order, stage])

  const createPaymentOrder = useCallback(async (
    rechargeAmount: number,
    config: StripePaymentConfiguration,
    currentUserId: number,
  ) => {
    let created: CreateOrderResponse | null = null
    try {
      created = await paymentApi.createOrder(buildStripeOrderRequest({
        amount: rechargeAmount,
        orderType: "balance",
      }))
      if (!attemptActiveRef.current) {
        return
      }
      if (created.payment_type !== "stripe" || !created.client_secret) {
        throw new Error("Stripe 支付通道未返回支付密钥")
      }
      const session = await startStripePaymentSession({
        userId: currentUserId,
        orderId: created.order_id,
        outTradeNo: created.out_trade_no,
        publishableKey: config.publishableKey,
        clientSecret: created.client_secret,
        amount: created.amount,
        payAmount: created.pay_amount,
        returnUrl: buildStripeConfirmationReturnUrl(created),
        customerEmail: userEmail,
      })
      if (attemptActiveRef.current) {
        setFlow({ stage: "waiting", order: created, sessionId: session.sessionId })
      } else {
        await closeActiveStripePaymentWindow({ clear: true })
      }
    } catch (error) {
      if (attemptActiveRef.current) {
        showErrorToast(error)
        if (created) {
          setFlow({ stage: "waiting", order: created, sessionId: null })
        } else {
          onOpenChange(false)
        }
      }
    }
  }, [onOpenChange, userEmail])

  useEffect(() => {
    if (!open || startedRef.current) {
      return
    }
    startedRef.current = true

    const validation = amount === null
      ? "请输入充值金额"
      : validateStripePaymentAmount(amount, paymentConfig)
    if (!userId || amount === null || !paymentConfig || validation || paymentConfig.balanceDisabled) {
      showToast(validation ?? "当前暂未开放余额充值", "error")
      onOpenChange(false)
      return
    }
    void closeActiveStripePaymentWindow({ clear: true })
      .then(() => createPaymentOrder(amount, paymentConfig, userId))
      .catch((error) => {
        if (attemptActiveRef.current) {
          showErrorToast(error)
          onOpenChange(false)
        }
      })
  }, [amount, createPaymentOrder, onOpenChange, open, paymentConfig, userId])

  useEffect(() => {
    attemptActiveRef.current = true
    return () => {
      attemptActiveRef.current = false
      void closeActiveStripePaymentWindow({ clear: true })
    }
  }, [])

  async function handleCancelOrder() {
    if (!order) {
      return
    }
    setCanceling(true)
    try {
      const result = await paymentApi.cancelOrder(order.order_id)
      setCancelConfirmOpen(false)
      if (result.message === "already_paid") {
        await refreshCurrentOrder(true)
      } else {
        await closeActiveStripePaymentWindow({ clear: true })
        showToast("订单已取消", "success")
        onOpenChange(false)
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "INVALID_STATUS") {
        setCancelConfirmOpen(false)
        await refreshCurrentOrder(true)
      } else {
        showErrorToast(error)
      }
    } finally {
      setCanceling(false)
    }
  }

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && (stage === "creating" || stage === "success")) {
      return
    }
    if (!nextOpen && stage === "waiting") {
      setCancelConfirmOpen(true)
      return
    }
    onOpenChange(nextOpen)
  }

  const needsReopen = stage === "waiting" && (windowState.sessionId !== sessionId
    || windowState.status === "closed"
    || windowState.status === "error")

  const dialogHasContent = hasRechargeDialogContent(stage, order !== null)

  return (
    <>
      <Dialog open={open && dialogHasContent} onOpenChange={handleDialogOpenChange}>
        <DialogContent size="md">
          {stage === "waiting" && order ? (
            <>
              <DialogHeader>
                <DialogTitle>等待充值到账</DialogTitle>
                <DialogDescription>主窗口仅以蜂鸟订单查询结果作为最终支付凭据。</DialogDescription>
              </DialogHeader>
              <DialogBody className="space-y-4 px-0.5">
                <div className="grid gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2">
                  <InfoItem label="充值余额" value={formatCurrency(order.amount)} />
                  <InfoItem label="实付金额" value={formatCnyAmount(order.pay_amount)} />
                  <InfoItem label="订单号" value={order.out_trade_no} mono />
                  <InfoItem label="剩余时间" value={formatRemaining(remainingMs)} />
                </div>
                <div className={needsReopen
                  ? "rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900"
                  : "rounded-xl border border-[#DDE5DE] bg-[#F0F5F1] px-3 py-2.5 text-xs leading-5 text-[#41604C]"}
                >
                  {needsReopen
                    ? windowState.error ?? (sessionId
                      ? "支付窗口已关闭，订单仍然保留，可重新打开后继续支付。"
                      : "支付窗口未能建立，订单仍然保留；请刷新状态或取消订单。")
                    : windowState.status === "submitted"
                      ? "支付请求已提交，正在安全刷新到账状态。"
                      : "安全支付窗口已打开，正在每 3 秒只读刷新订单状态。"}
                </div>
              </DialogBody>
              <DialogFooter className="sm:flex-wrap">
                <Button type="button" variant="outline" disabled={refreshing} onClick={() => setCancelConfirmOpen(true)}>取消订单</Button>
                {needsReopen && sessionId ? (
                  <Button type="button" variant="outline" onClick={() => void reopenStripePaymentSession(sessionId).catch(showErrorToast)}>
                    <ExternalLink className="size-4" />重新打开支付窗口
                  </Button>
                ) : null}
                <Button
                  type="button"
                  disabled={refreshing}
                  onClick={async () => {
                    setRefreshing(true)
                    try {
                      await refreshCurrentOrder(true)
                    } finally {
                      setRefreshing(false)
                    }
                  }}
                >
                  {refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                  {refreshing ? "刷新中..." : "刷新状态"}
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {stage === "success" && order ? (
            <ResultStage success title={`已到账 ${formatCurrency(order.amount)}`} description="正在刷新余额和订单。" />
          ) : null}
          {stage === "timeout" ? (
            <ResultStage title="订单已结束" description="订单已过期、取消或支付失败，可关闭后重新充值。" action={<Button onClick={() => onOpenChange(false)}>关闭</Button>} />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelConfirmOpen} onOpenChange={canceling ? undefined : setCancelConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>取消当前订单？</AlertDialogTitle>
            <AlertDialogDescription>取消后不能继续支付；如果已经付款，请先返回并刷新状态。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={canceling}>返回</AlertDialogCancel>
            <AlertDialogAction disabled={canceling} onClick={() => void handleCancelOrder()}>
              {canceling ? <Loader2 className="size-4 animate-spin" /> : <XCircle className="size-4" />}
              确认取消
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function ResultStage({
  success = false,
  title,
  description,
  action,
}: {
  success?: boolean
  title: string
  description: string
  action?: React.ReactNode
}) {
  return (
    <DialogBody className="flex min-h-64 flex-col items-center justify-center gap-4 text-center">
      <div className={success
        ? "flex size-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"
        : "flex size-16 items-center justify-center rounded-full bg-amber-100 text-amber-800"}
      >
        {success ? <CheckCircle2 className="size-10" /> : <AlertTriangle className="size-10" />}
      </div>
      <div><DialogTitle>{title}</DialogTitle><DialogDescription className="mt-2">{description}</DialogDescription></div>
      {action}
    </DialogBody>
  )
}

function InfoItem({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={mono ? "mt-1 truncate font-mono text-xs" : "mt-1 truncate font-medium"}>{value}</div>
    </div>
  )
}

function formatCnyAmount(value: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0)
}

function formatRemaining(value: number): string {
  const seconds = Math.max(0, Math.floor(value / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}
