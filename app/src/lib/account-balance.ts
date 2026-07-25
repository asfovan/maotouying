export type BalanceFreshness = "unknown" | "stale" | "fresh"

export type AccountBalanceState = {
  balance: number | null
  freshness: BalanceFreshness
  refreshing: boolean
  error: string | null
  verifiedAt: number | null
}

export const BALANCE_REVALIDATE_INTERVAL_MS = 2 * 60 * 1000

export function isCachedBalance(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

export function getCachedBalanceFreshness(balance: unknown): BalanceFreshness {
  return isCachedBalance(balance) ? "stale" : "unknown"
}
