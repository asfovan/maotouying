import type { PaymentPlan } from "@/lib/api/payment"

const DAY_MS = 24 * 60 * 60 * 1000

export function describePlanCycle(plan: PaymentPlan): string {
  const days = plan.validity_days ?? 0
  if (days >= 360 && days <= 370) return "猫头鹰年度会员"
  if (days >= 88 && days <= 95) return "猫头鹰季度会员"
  if (days >= 28 && days <= 32) return "猫头鹰月度会员"
  return `${days} 天猫头鹰会员`
}

export function computeNewExpiresAt(
  validityDays: number,
  currentExpiresAt: string | null,
): string {
  const now = new Date()
  const base = currentExpiresAt ? new Date(currentExpiresAt) : now
  const start = Number.isNaN(base.getTime()) || base.getTime() <= now.getTime() ? now : base
  const next = new Date(start)
  next.setUTCDate(next.getUTCDate() + validityDays)
  return next.toISOString()
}

export function getRemainingDays(value: string | null): number | null {
  if (!value) {
    return null
  }
  const expiresAt = new Date(value).getTime()
  if (Number.isNaN(expiresAt)) {
    return null
  }
  return Math.max(0, Math.ceil((expiresAt - Date.now()) / DAY_MS))
}

export function formatPlanPrice(value: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0)
}

export function getPlanFeatureLines(plan: PaymentPlan): string[] {
  if (Array.isArray(plan.features)) {
    return plan.features.map(cleanFeatureLine).filter(Boolean)
  }
  if (typeof plan.features === "string") {
    return plan.features
      .split(/\r?\n/)
      .map(cleanFeatureLine)
      .filter(Boolean)
  }
  if (plan.description) {
    return [plan.description]
  }
  return []
}

function cleanFeatureLine(value: string): string {
  return value.trim().replace(/^[·•*-]\s*/, "")
}
