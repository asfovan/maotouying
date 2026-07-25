import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { QRCodeSVG } from "qrcode.react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  CreditCard,
  Crown,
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
import { formatVipExpiresAt } from "@/components/account/format"
import {
  computeNewExpiresAt,
  describePlanCycle,
  formatPlanPrice,
} from "@/components/account/membership-utils"
import * as paymentApi from "@/lib/api/payment"
import { isPaidStatus, isTerminalFailureStatus } from "@/lib/api/payment"
import { cn } from "@/lib/utils"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { CreateOrderResponse, PaymentPlan } from "@/lib/api/payment"

type Stage = "select" | "creating" | "waiting" | "success" | "timeout"

interface PurchaseSubscriptionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: PaymentPlan | null
  currentExpiresAt: string | null
  onSuccess: () => string | null | undefined | Promise<string | null | undefined>
}

const VERIFY_INTERVAL_MS = 3000
const COUNTDOWN_INTERVAL_MS = 1000
const NETWORK_WARNING_THRESHOLD = 5
const SUCCESS_CLOSE_DELAY_MS = 2000

export function PurchaseSubscriptionDialog({
  open,
  onOpenChange,
  plan,
  currentExpiresAt,
  onSuccess,
}: PurchaseSubscriptionDialogProps) {
  const [stage, setStage] = useState<Stage>("select")
  const [order, setOrder] = useState<CreateOrderResponse | null>(null)
  const [remainingMs, setRemainingMs] = useState(0)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [verifying, setVerifying] = useState(false)

  const pollTimerRef = useRef<number | null>(null)
  const countdownTimerRef = useRef<number | null>(null)
  const successTimerRef = useRef<number | null>(null)
  const pollInflightRef = useRef(false)
  const networkFailStreakRef = useRef(0)
  const stageRef = useRef<Stage>(stage)
  const orderRef = useRef<CreateOrderResponse | null>(order)

  const canCreateOrder = stage === "select" && plan !== null

  const transitionStage = useCallback((next: Stage) => {
    stageRef.current = next
    setStage(next)
  }, [])

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
    pollInflightRef.current = false
  }, [])

  const cleanupPaymentSession = useCallback(() => {
    stopPolling()
  }, [stopPolling])

  const verifyCurrentOrder = useCallback(async (options: { manual?: boolean } = {}) => {
    const manual = options.manual === true
    const current = orderRef.current
    if (!current || pollInflightRef.current) {
      return
    }

    if (Date.now() >= new Date(current.expires_at).getTime()) {
      stopPolling()
      transitionStage("timeout")
      return
    }

    pollInflightRef.current = true
    try {
      const result = await paymentApi.verifyOrder(current.out_trade_no)
      networkFailStreakRef.current = 0

      if (stageRef.current !== "waiting") {
        return
      }

      if (isPaidStatus(result.status)) {
        stopPolling()
        transitionStage("success")
      } else if (isTerminalFailureStatus(result.status)) {
        stopPolling()
        transitionStage("timeout")
      } else if (manual) {
        showToast("支付尚未完成,请完成支付后再试", "warning")
      }
    } catch (err) {
      if (manual) {
        showErrorToast(err)
      } else {
        networkFailStreakRef.current += 1
        if (networkFailStreakRef.current >= NETWORK_WARNING_THRESHOLD) {
          showToast("连接不稳定,可点击「立即验证」手动重试", "warning")
          networkFailStreakRef.current = 0
        }
      }
    } finally {
      pollInflightRef.current = false
    }
  }, [stopPolling, transitionStage])

  const handleVerifyNow = useCallback(async () => {
    if (verifying) {
      return
    }
    setVerifying(true)
    try {
      await verifyCurrentOrder({ manual: true })
    } finally {
      setVerifying(false)
    }
  }, [verifyCurrentOrder, verifying])

  useEffect(() => {
    stageRef.current = stage
  }, [stage])

  useEffect(() => {
    orderRef.current = order
  }, [order])

  useEffect(() => {
    if (!open) {
      cleanupPaymentSession()
      return
    }

    transitionStage("select")
    setOrder(null)
    setRemainingMs(0)
    setCancelConfirmOpen(false)
    setCanceling(false)
    setVerifying(false)
    networkFailStreakRef.current = 0
    pollInflightRef.current = false
  }, [cleanupPaymentSession, open, transitionStage])

  useEffect(() => {
    if (!open || stage !== "waiting" || !order) {
      return
    }

    const expiresAt = new Date(order.expires_at).getTime()

    function updateRemaining() {
      setRemainingMs(Math.max(0, expiresAt - Date.now()))
    }

    updateRemaining()
    countdownTimerRef.current = window.setInterval(updateRemaining, COUNTDOWN_INTERVAL_MS)
    pollTimerRef.current = window.setInterval(() => {
      void verifyCurrentOrder()
    }, VERIFY_INTERVAL_MS)

    return () => {
      stopPolling()
    }
  }, [open, order, stage, stopPolling, verifyCurrentOrder])

  useEffect(() => {
    if (!open || stage !== "success") {
      return
    }

    successTimerRef.current = window.setTimeout(() => {
      cleanupPaymentSession()
      void Promise.resolve(onSuccess())
        .then((expiresAt) => {
          const formattedExpiresAt = formatVipExpiresAt(expiresAt)
          showToast(
            formattedExpiresAt === "-"
              ? "会员开通成功,会员状态稍后刷新"
              : `会员开通成功,有效期至 ${formattedExpiresAt}`,
            "success",
          )
        })
        .catch((err) => {
          showErrorToast(err)
        })
        .finally(() => {
          onOpenChange(false)
        })
    }, SUCCESS_CLOSE_DELAY_MS)

    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current)
        successTimerRef.current = null
      }
    }
  }, [cleanupPaymentSession, onOpenChange, onSuccess, open, stage])

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      cleanupPaymentSession()
    }
    onOpenChange(nextOpen)
  }

  async function handleCreateOrder() {
    if (!plan) {
      showToast("请选择会员套餐", "error")
      return
    }

    transitionStage("creating")
    try {
      const created = await paymentApi.createOrder({
        amount: roundAmount(plan.price),
        payment_type: "alipay",
        order_type: "subscription",
        plan_id: plan.id,
        is_mobile: false,
      })
      if (!created.qr_code && !created.pay_url) {
        throw new Error("支付通道未返回二维码或支付链接,请稍后重试")
      }
      setOrder(created)
      transitionStage("waiting")
    } catch (err) {
      showErrorToast(err)
      transitionStage("select")
    }
  }

  async function handleCancelOrder() {
    const current = orderRef.current
    if (!current) {
      return
    }

    setCanceling(true)
    try {
      const result = await paymentApi.cancelOrder(current.order_id)
      setCancelConfirmOpen(false)

      if (result.message === "already_paid") {
        showToast("订单已支付,正在开通会员", "success")
        transitionStage("success")
      } else {
        showToast("订单已取消", "success")
        cleanupPaymentSession()
        onOpenChange(false)
      }
    } catch (err) {
      showErrorToast(err)
    } finally {
      setCanceling(false)
    }
  }

  function handleClose() {
    cleanupPaymentSession()
    onOpenChange(false)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent
          size="md"
          className="z-[90]"
          overlayClassName="z-[90]"
        >
          {stage === "select" && plan ? (
            <SelectStage
              canCreateOrder={canCreateOrder}
              currentExpiresAt={currentExpiresAt}
              plan={plan}
              onClose={handleClose}
              onCreateOrder={() => void handleCreateOrder()}
            />
          ) : null}

          {stage === "creating" ? <CreatingStage /> : null}

          {stage === "waiting" && order ? (
            <WaitingStage
              order={order}
              remainingMs={remainingMs}
              verifying={verifying}
              onCancel={() => setCancelConfirmOpen(true)}
              onVerifyNow={() => void handleVerifyNow()}
            />
          ) : null}

          {stage === "success" ? (
            <ResultStage
              icon={<CheckCircle2 className="h-10 w-10" />}
              iconClassName="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
              title="支付已确认"
              description="正在刷新会员状态,窗口将在 2 秒后自动关闭"
            />
          ) : null}

          {stage === "timeout" ? (
            <ResultStage
              icon={<AlertTriangle className="h-10 w-10" />}
              iconClassName="bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              title="订单已过期"
              description="如果你已完成支付,请稍后在会员页或钱包订单中手动确认。"
              action={<Button type="button" onClick={handleClose}>关闭</Button>}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelConfirmOpen} onOpenChange={canceling ? undefined : setCancelConfirmOpen}>
        <AlertDialogContent className="gap-0 bg-[#FAF9F5] p-0">
          <AlertDialogHeader className="gap-0 px-5 pt-5">
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-lg bg-[#FBF4F3] text-destructive">
                <XCircle className="size-4" />
              </div>
              <AlertDialogTitle className="text-sm">取消当前订单？</AlertDialogTitle>
            </div>
            <AlertDialogDescription className="mt-3 text-xs leading-5">
              取消后该订单将不能继续支付。
            </AlertDialogDescription>
            <div className="mt-4 rounded-lg bg-[#FBF4F3] px-3 py-2.5 text-xs leading-5 text-[#9A4F47]">
              如果已经完成付款，请返回并点击「我已支付，立即验证」，避免重复创建订单。
            </div>
          </AlertDialogHeader>
          <AlertDialogFooter className="mx-0 mb-0 mt-5 border-t-0 bg-transparent px-5 pb-5 pt-0">
            <AlertDialogCancel className="text-xs font-normal" disabled={canceling}>
              返回
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-[#FBF4F3] text-xs font-normal text-destructive hover:bg-[#F6E8E6]"
              disabled={canceling}
              onClick={() => void handleCancelOrder()}
            >
              {canceling ? <Loader2 className="size-4 animate-spin" /> : null}
              确认取消
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

interface SelectStageProps {
  canCreateOrder: boolean
  currentExpiresAt: string | null
  plan: PaymentPlan
  onClose: () => void
  onCreateOrder: () => void
}

function SelectStage({
  canCreateOrder,
  currentExpiresAt,
  plan,
  onClose,
  onCreateOrder,
}: SelectStageProps) {
  const nextExpiresAt = useMemo(
    () => computeNewExpiresAt(plan.validity_days, currentExpiresAt),
    [currentExpiresAt, plan.validity_days],
  )
  const isRenewal = currentExpiresAt
    ? new Date(currentExpiresAt).getTime() > Date.now()
    : false

  return (
    <>
      <DialogHeader>
        <DialogTitle>支付宝开通会员</DialogTitle>
        <DialogDescription>确认套餐后创建订单,并在当前窗口显示支付二维码。</DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4 px-0.5">
        <div className="rounded-lg border bg-muted/20 p-4">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[#F5EEDC] text-[#94651D] ring-1 ring-[#D9BE82]/60">
              <Crown className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{describePlanCycle(plan)}</div>
              <div className="mt-1 text-xs text-muted-foreground">{plan.name}</div>
              {plan.description ? (
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{plan.description}</p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="grid gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-2">
          <InfoItem label="套餐价格" value={formatPlanPrice(plan.price)} />
          <InfoItem label="有效天数" value={`${plan.validity_days} 天`} />
          <InfoItem
            label={isRenewal ? "续费后到期日" : "开通后到期日"}
            value={formatVipExpiresAt(nextExpiresAt)}
          />
          <InfoItem label="支付方式" value="支付宝" />
        </div>
      </DialogBody>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="button" disabled={!canCreateOrder} onClick={onCreateOrder}>
          <CreditCard className="h-4 w-4" />
          支付宝支付
        </Button>
      </DialogFooter>
    </>
  )
}

function CreatingStage() {
  return (
    <DialogBody className="flex min-h-64 flex-col items-center justify-center gap-3 text-center">
      <Loader2 className="h-8 w-8 animate-spin text-emphasis" />
      <div>
        <DialogTitle>正在创建订单...</DialogTitle>
        <DialogDescription className="mt-2">请稍候。</DialogDescription>
      </div>
    </DialogBody>
  )
}

interface WaitingStageProps {
  order: CreateOrderResponse
  remainingMs: number
  verifying: boolean
  onCancel: () => void
  onVerifyNow: () => void
}

function WaitingStage({
  order,
  remainingMs,
  verifying,
  onCancel,
  onVerifyNow,
}: WaitingStageProps) {
  const qrPayload = order.qr_code || order.pay_url

  return (
    <>
      <DialogHeader>
        <DialogTitle>请用支付宝扫码支付</DialogTitle>
        <DialogDescription>使用手机支付宝扫描下方二维码,支付完成后将自动开通会员。</DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4 px-0.5">
        <div className="flex flex-col items-center gap-3 rounded-lg border bg-muted/20 p-4">
          {qrPayload ? (
            <div className="rounded-md bg-white p-3 shadow-sm">
              <QRCodeSVG
                value={qrPayload}
                size={196}
                level="M"
                marginSize={0}
              />
            </div>
          ) : (
            <div className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">
              未获取到支付二维码
            </div>
          )}
          <div className="text-center text-xs text-muted-foreground">
            打开手机支付宝 → 扫一扫,扫描上方二维码
          </div>
        </div>

        <div className="rounded-lg border bg-muted/20 p-4">
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <InfoItem label="订单金额" value={formatPlanPrice(order.amount)} />
            <InfoItem label="实付金额" value={formatPlanPrice(order.pay_amount)} />
            <InfoItem label="订单号" value={order.out_trade_no} mono />
            <InfoItem label="剩余时间" value={formatRemaining(remainingMs)} />
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-primary/15 bg-muted p-3 text-sm text-emphasis">
          <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>每 3 秒自动验证一次支付状态,也可以手动立即验证。</span>
        </div>
      </DialogBody>

      <DialogFooter className="sm:flex-wrap">
        <Button type="button" variant="outline" onClick={onCancel} disabled={verifying}>
          取消订单
        </Button>
        <Button type="button" onClick={onVerifyNow} disabled={verifying}>
          {verifying ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          {verifying ? "验证中..." : "我已支付,立即验证"}
        </Button>
      </DialogFooter>
    </>
  )
}

interface ResultStageProps {
  icon: ReactNode
  iconClassName: string
  title: string
  description: string
  action?: ReactNode
}

function ResultStage({
  icon,
  iconClassName,
  title,
  description,
  action,
}: ResultStageProps) {
  return (
    <DialogBody className="flex min-h-64 flex-col items-center justify-center gap-4 text-center">
      <div className={cn("flex size-16 items-center justify-center rounded-full", iconClassName)}>
        {icon}
      </div>
      <div>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="mt-2">{description}</DialogDescription>
      </div>
      {action ? <div>{action}</div> : null}
    </DialogBody>
  )
}

function InfoItem({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("mt-1 truncate font-medium", mono && "font-mono text-xs")}>{value}</div>
    </div>
  )
}

function roundAmount(value: number): number {
  return Math.round(value * 100) / 100
}

function formatRemaining(value: number): string {
  const totalSeconds = Math.max(0, Math.floor(value / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}
