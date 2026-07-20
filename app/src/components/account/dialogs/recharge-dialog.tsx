import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { QRCodeSVG } from "qrcode.react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  CreditCard,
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import * as paymentApi from "@/lib/api/payment"
import { isPaidStatus, isTerminalFailureStatus } from "@/lib/api/payment"
import { getErrorMessage } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { CheckoutInfo, CreateOrderResponse } from "@/lib/api/payment"

type Stage = "select" | "creating" | "waiting" | "success" | "timeout"

interface RechargeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void | Promise<void>
}

const QUICK_AMOUNTS = [10, 20, 50, 100] as const
const VERIFY_INTERVAL_MS = 3000
const COUNTDOWN_INTERVAL_MS = 1000
const NETWORK_WARNING_THRESHOLD = 5
const SUCCESS_CLOSE_DELAY_MS = 2000

export function RechargeDialog({
  open,
  onOpenChange,
  onSuccess,
}: RechargeDialogProps) {
  const [stage, setStage] = useState<Stage>("select")
  const [checkoutInfo, setCheckoutInfo] = useState<CheckoutInfo | null>(null)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [amountInput, setAmountInput] = useState("")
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

  const amount = useMemo(() => parseAmountInput(amountInput), [amountInput])
  const amountValidation = useMemo(
    () => amount === null ? null : validateAmount(amount, checkoutInfo),
    [amount, checkoutInfo],
  )
  const alipayInfo = checkoutInfo?.methods?.alipay
  const minAmount = Math.max(
    effectiveMin(checkoutInfo?.global_min),
    effectiveMin(alipayInfo?.single_min),
  )
  const maxAmount = Math.min(
    effectiveMax(checkoutInfo?.global_max),
    effectiveMax(alipayInfo?.single_max),
  )
  const hasValidAmountRange =
    alipayInfo !== undefined &&
    minAmount >= 0 &&
    maxAmount > 0 &&
    maxAmount >= minAmount
  const canCreateOrder =
    stage === "select" &&
    checkoutInfo !== null &&
    !checkoutLoading &&
    amount !== null &&
    !amountValidation &&
    hasValidAmountRange &&
    !checkoutInfo.balance_disabled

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
        showToast(`已到账 ${formatCurrency(result.amount)}`, "success")
      } else if (isTerminalFailureStatus(result.status)) {
        stopPolling()
        transitionStage("timeout")
      } else if (manual) {
        showToast("支付尚未到账,请完成支付后再试", "warning")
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
    if (!open) {
      return
    }

    let cancelled = false
    setCheckoutLoading(true)
    setCheckoutError(null)

    paymentApi.getCheckoutInfo()
      .then((data) => {
        if (cancelled) {
          return
        }
        setCheckoutInfo(data)
        setAmountInput("")
      })
      .catch((err) => {
        if (!cancelled) {
          setCheckoutError(getErrorMessage(err))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCheckoutLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [open])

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
    if (!checkoutInfo || amount === null || amountValidation || checkoutInfo.balance_disabled) {
      showToast(amountValidation ?? "请输入充值金额", "error")
      return
    }

    transitionStage("creating")
    try {
      const created = await paymentApi.createOrder({
        amount: roundAmount(amount),
        payment_type: "alipay",
        order_type: "balance",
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
        showToast("订单已支付,正在到账", "success")
        transitionStage("success")
      } else {
        showToast("订单已取消", "success")
        cleanupPaymentSession()
        await onSuccess()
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
        <DialogContent size="md">
          {stage === "select" ? (
            <SelectStage
              amount={amount}
              amountInput={amountInput}
              amountValidation={amountValidation}
              canCreateOrder={canCreateOrder}
              checkoutError={checkoutError}
              checkoutInfo={checkoutInfo}
              checkoutLoading={checkoutLoading}
              hasValidAmountRange={hasValidAmountRange}
              maxAmount={maxAmount}
              minAmount={minAmount}
              onAmountInputChange={setAmountInput}
              onClose={handleClose}
              onCreateOrder={() => void handleCreateOrder()}
              onRetryCheckout={() => {
                setCheckoutInfo(null)
                setCheckoutError(null)
                setCheckoutLoading(true)
                paymentApi.getCheckoutInfo()
                  .then((data) => {
                    setCheckoutInfo(data)
                    setAmountInput("")
                  })
                  .catch((err) => setCheckoutError(getErrorMessage(err)))
                  .finally(() => setCheckoutLoading(false))
              }}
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

          {stage === "success" && order ? (
            <ResultStage
              icon={<CheckCircle2 className="h-10 w-10" />}
              iconClassName="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
              title={`已到账 ${formatCurrency(order.amount)}`}
              description="窗口将在 2 秒后自动关闭"
            />
          ) : null}

          {stage === "timeout" ? (
            <ResultStage
              icon={<AlertTriangle className="h-10 w-10" />}
              iconClassName="bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              title="订单已过期"
              description="如果你已完成支付,请稍后在订单列表点「验证」手动确认。"
              action={<Button type="button" onClick={handleClose}>关闭</Button>}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelConfirmOpen} onOpenChange={canceling ? undefined : setCancelConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>取消当前订单?</AlertDialogTitle>
            <AlertDialogDescription>
              取消后该订单不能继续支付。如果已经完成付款,请点击「我已支付,立即验证」。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={canceling}>返回</AlertDialogCancel>
            <AlertDialogAction disabled={canceling} onClick={() => void handleCancelOrder()}>
              {canceling ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
              确认取消
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

interface SelectStageProps {
  amount: number | null
  amountInput: string
  amountValidation: string | null
  canCreateOrder: boolean
  checkoutError: string | null
  checkoutInfo: CheckoutInfo | null
  checkoutLoading: boolean
  hasValidAmountRange: boolean
  maxAmount: number
  minAmount: number
  onAmountInputChange: (value: string) => void
  onClose: () => void
  onCreateOrder: () => void
  onRetryCheckout: () => void
}

function SelectStage({
  amount,
  amountInput,
  amountValidation,
  canCreateOrder,
  checkoutError,
  checkoutInfo,
  checkoutLoading,
  hasValidAmountRange,
  maxAmount,
  minAmount,
  onAmountInputChange,
  onClose,
  onCreateOrder,
  onRetryCheckout,
}: SelectStageProps) {
  const alipayInfo = checkoutInfo?.methods?.alipay

  return (
    <>
      <DialogHeader>
        <DialogTitle>支付宝充值</DialogTitle>
        <DialogDescription>选择充值金额后将打开支付宝支付窗口。</DialogDescription>
      </DialogHeader>

      <DialogBody className="px-0.5">
        {checkoutLoading ? (
          <div className="flex h-44 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            加载充值配置...
          </div>
        ) : checkoutError ? (
          <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
            <div className="flex items-start gap-2 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{checkoutError}</span>
            </div>
            <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onRetryCheckout}>
              <RefreshCw className="h-4 w-4" />
              重试
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-4 gap-2">
              {QUICK_AMOUNTS.map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant={amount === value ? "default" : "outline"}
                  onClick={() => onAmountInputChange(String(value))}
                >
                  {formatCurrency(value)}
                </Button>
              ))}
            </div>

            <div className="space-y-2">
              <Label htmlFor="recharge-amount">自定义金额</Label>
              <Input
                id="recharge-amount"
                type="number"
                inputMode="decimal"
                min={minAmount > 0 ? minAmount : undefined}
                max={Number.isFinite(maxAmount) ? maxAmount : undefined}
                step="0.01"
                placeholder={formatAmountPlaceholder(minAmount, maxAmount, hasValidAmountRange)}
                value={amountInput}
                onChange={(event) => onAmountInputChange(event.target.value)}
              />
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>
                  单笔范围:
                  {hasValidAmountRange
                    ? formatAmountRange(minAmount, maxAmount)
                    : "充值配置暂不可用"}
                </span>
                <span>手续费率:{formatPercent(checkoutInfo?.recharge_fee_rate ?? alipayInfo?.fee_rate ?? 0)}</span>
                <span>到账系数:{formatMultiplier(checkoutInfo?.balance_recharge_multiplier ?? 1)}</span>
              </div>
              {amountValidation ? (
                <p className="text-xs text-destructive">{amountValidation}</p>
              ) : null}
            </div>

            {checkoutInfo?.balance_disabled ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                当前暂未开放余额充值。
              </div>
            ) : null}
          </div>
        )}
      </DialogBody>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="button" disabled={!canCreateOrder} onClick={onCreateOrder}>
          <CreditCard className="h-4 w-4" />
          下一步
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
        <DialogDescription>使用手机支付宝扫描下方二维码,支付完成后将自动到账。</DialogDescription>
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
            <InfoItem label="订单金额" value={formatCurrency(order.amount)} />
            <InfoItem label="实付金额" value={formatCurrency(order.pay_amount)} />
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

function parseAmountInput(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  return Number(trimmed)
}

function validateAmount(amount: number, checkoutInfo: CheckoutInfo | null): string | null {
  if (!checkoutInfo) {
    return null
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return "请输入有效充值金额"
  }

  const alipayInfo = checkoutInfo.methods?.alipay
  if (!alipayInfo) {
    return "支付宝充值暂未开放"
  }

  // Backend convention: 0 means "no limit". Treat 0 as unbounded on each side.
  const minAmount = Math.max(
    effectiveMin(checkoutInfo.global_min),
    effectiveMin(alipayInfo.single_min),
  )
  const maxAmount = Math.min(
    effectiveMax(checkoutInfo.global_max),
    effectiveMax(alipayInfo.single_max),
  )

  if (maxAmount <= 0 || maxAmount < minAmount) {
    return "充值配置异常,请稍后再试"
  }

  if (minAmount > 0 && amount < minAmount) {
    return `充值金额不能低于 ${formatCurrency(minAmount)}`
  }
  if (Number.isFinite(maxAmount) && amount > maxAmount) {
    return `充值金额不能高于 ${formatCurrency(maxAmount)}`
  }

  return null
}

// Backend uses 0 as a sentinel meaning "no limit" on this side.
// Translate that into a JS-friendly bound (0 for min, +Infinity for max).
function effectiveMin(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0
  }
  return value
}

function effectiveMax(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return Number.POSITIVE_INFINITY
  }
  return value
}

function formatAmountPlaceholder(
  minAmount: number,
  maxAmount: number,
  hasValidAmountRange: boolean,
): string {
  if (!hasValidAmountRange) {
    return "请输入充值金额"
  }
  if (minAmount > 0) {
    return `最低 ${formatCurrency(minAmount)}`
  }
  if (Number.isFinite(maxAmount)) {
    return `最高 ${formatCurrency(maxAmount)}`
  }
  return "请输入充值金额"
}

function formatAmountRange(minAmount: number, maxAmount: number): string {
  const minStr = minAmount > 0 ? formatCurrency(minAmount) : "不限"
  const maxStr = Number.isFinite(maxAmount) ? formatCurrency(maxAmount) : "不限"
  return `${minStr} - ${maxStr}`
}

function roundAmount(value: number): number {
  return Math.round(value * 100) / 100
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0)
}

function formatPercent(value: number): string {
  const normalized = Number.isFinite(value) ? value : 0
  return `${(normalized * 100).toFixed(2).replace(/\.?0+$/, "")}%`
}

function formatMultiplier(value: number): string {
  const normalized = Number.isFinite(value) ? value : 1
  return `${normalized.toFixed(2).replace(/\.?0+$/, "")}x`
}

function formatRemaining(value: number): string {
  const totalSeconds = Math.max(0, Math.floor(value / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}
