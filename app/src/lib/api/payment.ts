import { apiGet, apiPost } from "@/lib/api-client"

export type PaymentMethodInfo = {
  payment_type: string
  fee_rate: number
  daily_limit: number
  single_min: number
  single_max: number
}

export type CheckoutInfo = {
  methods: Record<string, PaymentMethodInfo>
  global_min: number
  global_max: number
  balance_recharge_multiplier: number
  recharge_fee_rate: number
  balance_disabled: boolean
  help_text?: string
  help_image_url?: string
}

export type CreateOrderRequest = {
  amount: number
  payment_type: "alipay"
  order_type: "balance"
  is_mobile?: boolean | null
}

// Backend status string values are uppercase — see payment/types.go.
export type PaymentOrderStatus =
  | "PENDING"
  | "PAID"
  | "RECHARGING"
  | "COMPLETED"
  | "EXPIRED"
  | "CANCELLED"
  | "FAILED"
  | "REFUNDED"
  | (string & {})

export type CreateOrderResponse = {
  order_id: number
  amount: number
  pay_amount: number
  fee_rate: number
  status: PaymentOrderStatus
  out_trade_no: string
  pay_url: string
  qr_code: string
  expires_at: string
  resume_token?: string
}

export type PaymentOrder = {
  id: number
  user_id: number
  amount: number
  pay_amount: number
  fee_rate: number
  status: PaymentOrderStatus
  out_trade_no: string
  payment_type: string
  order_type: string
  created_at: string
  expires_at: string
  paid_at?: string | null
  completed_at?: string | null
  refund_amount?: number
  plan_id?: number | null
}

// From the user's perspective PAID / RECHARGING / COMPLETED all mean "money
// is on the way or already credited" — the dialog and the order list both
// treat them as success.
export function isPaidStatus(status: string): boolean {
  return status === "PAID" || status === "RECHARGING" || status === "COMPLETED"
}

export function isPendingStatus(status: string): boolean {
  return status === "PENDING"
}

export function isTerminalFailureStatus(status: string): boolean {
  return status === "EXPIRED" || status === "CANCELLED" || status === "FAILED"
}

export type ListOrdersParams = {
  page?: number
  page_size?: number
  status?: string
  payment_type?: string
  order_type?: string
}

export type PaginatedResponse<T> = {
  items: T[]
  total: number
  page: number
  page_size: number
}

type QueryValue = string | number | boolean

const CHECKOUT_INFO_TTL_MS = 5 * 60 * 1000

let checkoutInfoCache: { data: CheckoutInfo; expiresAt: number } | null = null
let checkoutInfoInflight: Promise<CheckoutInfo> | null = null

export function getCheckoutInfo(): Promise<CheckoutInfo> {
  if (checkoutInfoCache && checkoutInfoCache.expiresAt > Date.now()) {
    return Promise.resolve(checkoutInfoCache.data)
  }

  if (checkoutInfoInflight) {
    return checkoutInfoInflight
  }

  checkoutInfoInflight = apiGet<unknown>("/payment/checkout-info")
    .then((payload) => {
      const data = normalizeCheckoutInfo(payload)
      checkoutInfoCache = {
        data,
        expiresAt: Date.now() + CHECKOUT_INFO_TTL_MS,
      }
      return data
    })
    .finally(() => {
      checkoutInfoInflight = null
    })

  return checkoutInfoInflight
}

function normalizeCheckoutInfo(payload: unknown): CheckoutInfo {
  const source = isRecord(payload) ? payload : {}
  const methodsSource = isRecord(source.methods) ? source.methods : {}
  const methods: Record<string, PaymentMethodInfo> = {}

  for (const [key, value] of Object.entries(methodsSource)) {
    if (isRecord(value)) {
      methods[key] = normalizePaymentMethod(key, value)
    }
  }

  const alipay = methods.alipay
  const globalMin = firstPositiveNumber(
    source.global_min,
    source.globalMin,
    source.min_amount,
    source.minAmount,
    source.min,
  ) ?? alipay?.single_min ?? 0
  const globalMax = firstPositiveNumber(
    source.global_max,
    source.globalMax,
    source.max_amount,
    source.maxAmount,
    source.max,
  ) ?? alipay?.single_max ?? 0

  return {
    methods,
    global_min: globalMin,
    global_max: globalMax,
    balance_recharge_multiplier: toNumber(
      source.balance_recharge_multiplier ?? source.balanceRechargeMultiplier,
      1,
    ),
    recharge_fee_rate: toNumber(source.recharge_fee_rate ?? source.rechargeFeeRate, 0),
    balance_disabled: Boolean(source.balance_disabled ?? source.balanceDisabled),
    help_text: toOptionalString(source.help_text ?? source.helpText),
    help_image_url: toOptionalString(source.help_image_url ?? source.helpImageUrl),
  }
}

function normalizePaymentMethod(
  key: string,
  source: Record<string, unknown>,
): PaymentMethodInfo {
  return {
    payment_type: toString(source.payment_type ?? source.paymentType, key),
    fee_rate: toNumber(source.fee_rate ?? source.feeRate, 0),
    daily_limit: toNumber(source.daily_limit ?? source.dailyLimit, 0),
    single_min: firstPositiveNumber(
      source.single_min,
      source.singleMin,
      source.min_amount,
      source.minAmount,
      source.min,
    ) ?? 0,
    single_max: firstPositiveNumber(
      source.single_max,
      source.singleMax,
      source.max_amount,
      source.maxAmount,
      source.max,
    ) ?? 0,
  }
}

export function createOrder(req: CreateOrderRequest): Promise<CreateOrderResponse> {
  return apiPost<CreateOrderResponse>("/payment/orders", req)
}

export function verifyOrder(out_trade_no: string): Promise<PaymentOrder> {
  return apiPost<PaymentOrder>("/payment/orders/verify", { out_trade_no })
}

export async function listOrders(
  params: ListOrdersParams = {},
): Promise<PaginatedResponse<PaymentOrder>> {
  const query: Record<string, QueryValue> = {}

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      query[key] = value
    }
  }

  const page = await apiGet<unknown>("/payment/orders/my", query)
  return normalizeOrdersResponse(page, params)
}

function normalizeOrdersResponse(
  payload: unknown,
  params: ListOrdersParams,
): PaginatedResponse<PaymentOrder> {
  if (Array.isArray(payload)) {
    return {
      items: payload as PaymentOrder[],
      total: payload.length,
      page: params.page ?? 1,
      page_size: params.page_size ?? payload.length,
    }
  }

  if (!isRecord(payload)) {
    return {
      items: [],
      total: 0,
      page: params.page ?? 1,
      page_size: params.page_size ?? 20,
    }
  }

  const items = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.items)
      ? payload.items
      : []

  return {
    items: items as PaymentOrder[],
    total: toFiniteNumber(payload.total, items.length),
    page: toFiniteNumber(payload.page, params.page ?? 1),
    page_size: toFiniteNumber(payload.page_size, params.page_size ?? items.length),
  }
}

function toFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function toNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }
  return fallback
}

function firstPositiveNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = toNumber(value, Number.NaN)
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed
    }
  }
  return undefined
}

function toString(value: unknown, fallback: string): string {
  return typeof value === "string" && value ? value : fallback
}

function toOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function cancelOrder(id: number): Promise<{ message: string }> {
  return apiPost<{ message: string }>(`/payment/orders/${id}/cancel`, {})
}

export const paymentApi = {
  getCheckoutInfo,
  createOrder,
  verifyOrder,
  listOrders,
  cancelOrder,
}
