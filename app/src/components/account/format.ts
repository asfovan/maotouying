import {
  isPaidStatus,
  isPendingStatus,
  isTerminalFailureStatus,
} from "@/lib/api/payment"

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0)
}

export function formatPercent(value: number): string {
  const normalized = Number.isFinite(value) ? value : 0
  return `${(normalized * 100).toFixed(2).replace(/\.?0+$/, "")}%`
}

export function formatDateTime(value?: string | number | null): string {
  if (value === undefined || value === null || value === "") {
    return "-"
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "-"
  }
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date)
}

export function formatVipExpiresAt(value?: string | null): string {
  if (!value) {
    return "-"
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "-"
  }
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

export function formatPaymentType(value: string): string {
  if (value === "stripe") return "Stripe"
  if (value === "alipay") return "支付宝"
  if (value === "wxpay") return "微信支付"
  return value || "-"
}

export function formatOrderType(value: string): string {
  if (value === "balance") return "余额充值"
  if (value === "subscription") return "猫头鹰会员订阅"
  return value || "-"
}

export function formatOrderStatus(status: string): string {
  const labels: Record<string, string> = {
    PENDING: "待支付",
    PAID: "已支付",
    RECHARGING: "入账中",
    COMPLETED: "已完成",
    EXPIRED: "已过期",
    CANCELLED: "已取消",
    FAILED: "失败",
    REFUNDED: "已退款",
  }
  return labels[status] ?? status
}

export function getOrderBadgeVariant(
  status: string,
): "success" | "pending" | "muted" | "warning" {
  if (isPaidStatus(status)) return "success"
  if (isPendingStatus(status)) return "pending"
  if (isTerminalFailureStatus(status)) return "muted"
  return "warning"
}

export function formatRedeemType(type: string): string {
  const labels: Record<string, string> = {
    balance: "余额",
    admin_balance: "余额",
    subscription: "订阅",
    concurrency: "并发",
  }
  return labels[type] ?? type
}

export function formatRedeemStatus(status: string): string {
  const labels: Record<string, string> = {
    unused: "未使用",
    used: "已使用",
    expired: "已过期",
  }
  return labels[status] ?? status
}
