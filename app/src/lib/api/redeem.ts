import { apiGet, apiPost } from "@/lib/api-client"

export type RedeemCodeType = "balance" | "subscription" | "concurrency" | "admin_balance"

export type RedeemCode = {
  id: number
  code: string
  type: RedeemCodeType | string
  value: number
  status: "unused" | "used" | "expired" | string
  used_at?: string | null
  validity_days?: number | null
  group_id?: number | null
  notes?: string | null
  created_at: string
}

export type GetHistoryParams = {
  limit?: number
}

type QueryValue = string | number | boolean

export function redeem(code: string): Promise<RedeemCode> {
  return apiPost<RedeemCode>("/redeem", { code })
}

export async function getHistory(params: GetHistoryParams = {}): Promise<RedeemCode[]> {
  const query: Record<string, QueryValue> = {}

  if (params.limit !== undefined) {
    query.limit = params.limit
  }

  const payload = await apiGet<unknown>("/redeem/history", query)
  if (Array.isArray(payload)) {
    return payload as RedeemCode[]
  }
  if (isRecord(payload) && Array.isArray(payload.data)) {
    return payload.data as RedeemCode[]
  }
  return []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const redeemApi = {
  redeem,
  getHistory,
}
