import { apiGet, apiPost } from "@/lib/api-client"
import { UNIFIED_ENDPOINT } from "@/lib/zhenguo-models"

export type PaymentType = "stripe" | "alipay" | "wxpay" | (string & {})
export type PaymentOrderType = "balance" | "subscription"

export type PaymentMethodInfo = {
  payment_type: string
  fee_rate: number | null
  daily_limit: number | null
  single_min: number | null
  single_max: number | null
  available?: boolean
}

export type CheckoutInfo = {
  methods: Record<string, PaymentMethodInfo>
  global_min: number
  global_max: number
  balance_recharge_multiplier: number | null
  recharge_fee_rate: number | null
  balance_disabled: boolean | null
  help_text?: string
  help_image_url?: string
  stripe_publishable_key?: string
}

export type PaymentConfig = {
  enabled: boolean | null
  min_amount: number | null
  max_amount: number | null
  balance_disabled: boolean | null
  balance_recharge_multiplier: number | null
  recharge_fee_rate: number | null
  stripe_publishable_key?: string
}

export type StripePaymentConfiguration = {
  available: boolean
  unavailableReason: string | null
  publishableKey: string
  minAmount: number
  maxAmount: number | null
  feeRate: number
  balanceRechargeMultiplier: number
  balanceDisabled: boolean
}

export type CreateOrderRequest = {
  amount: number
  payment_type: "stripe"
  order_type: PaymentOrderType
  plan_id?: number
  is_mobile?: boolean | null
  return_url: string
  payment_source: "hosted_redirect"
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
  payment_type: string
  result_type?: "order_created" | "oauth_required" | "jsapi_ready" | (string & {})
  pay_url?: string
  qr_code?: string
  client_secret?: string
  payment_mode?: string
  expires_at: string
  resume_token?: string
}

export type PaymentPlan = {
  id: number
  group_id?: number
  group_platform?: string
  name: string
  description?: string | null
  price: number
  original_price?: number | null
  validity_days: number
  validity_unit?: string
  features?: string | string[] | null
  product_name?: string | null
  membership_product_key?: string | null
  for_sale?: boolean
  sort_order?: number | null
  display_order?: number | null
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

const MEMBERSHIP_PRODUCT_KEY = "lawyer"
const CHECKOUT_INFO_TTL_MS = 5 * 60 * 1000
export const STRIPE_PAYMENT_RETURN_URL = `${UNIFIED_ENDPOINT}/payment/result`

let checkoutInfoCache: { data: CheckoutInfo; expiresAt: number } | null = null
let checkoutInfoInflight: Promise<CheckoutInfo> | null = null
let stripeConfigCache: { data: StripePaymentConfiguration; expiresAt: number } | null = null
let stripeConfigInflight: Promise<StripePaymentConfiguration> | null = null
let paymentConfigurationCacheGeneration = 0

export function getCheckoutInfo(): Promise<CheckoutInfo> {
  if (checkoutInfoCache && checkoutInfoCache.expiresAt > Date.now()) {
    return Promise.resolve(checkoutInfoCache.data)
  }

  if (checkoutInfoInflight) {
    return checkoutInfoInflight
  }

  const generation = paymentConfigurationCacheGeneration
  const pending = apiGet<unknown>("/payment/checkout-info")
    .then((payload) => {
      const data = normalizeCheckoutInfo(payload)
      if (generation === paymentConfigurationCacheGeneration) {
        checkoutInfoCache = {
          data,
          expiresAt: Date.now() + CHECKOUT_INFO_TTL_MS,
        }
      }
      return data
    })
    .finally(() => {
      if (checkoutInfoInflight === pending) {
        checkoutInfoInflight = null
      }
    })

  checkoutInfoInflight = pending
  return pending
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

  const globalMin = firstNonNegativeNumber(
    source.global_min,
    source.globalMin,
    source.min_amount,
    source.minAmount,
    source.min,
  ) ?? 0
  const globalMax = firstNonNegativeNumber(
    source.global_max,
    source.globalMax,
    source.max_amount,
    source.maxAmount,
    source.max,
  ) ?? 0

  return {
    methods,
    global_min: globalMin,
    global_max: globalMax,
    balance_recharge_multiplier: toOptionalFiniteNumber(
      source.balance_recharge_multiplier ?? source.balanceRechargeMultiplier,
    ),
    recharge_fee_rate: toOptionalFiniteNumber(
      source.recharge_fee_rate ?? source.rechargeFeeRate,
    ),
    balance_disabled: toOptionalBoolean(source.balance_disabled ?? source.balanceDisabled),
    help_text: toOptionalString(source.help_text ?? source.helpText),
    help_image_url: toOptionalString(source.help_image_url ?? source.helpImageUrl),
    stripe_publishable_key: toOptionalString(
      source.stripe_publishable_key ?? source.stripePublishableKey,
    ),
  }
}

function normalizePaymentMethod(
  key: string,
  source: Record<string, unknown>,
): PaymentMethodInfo {
  return {
    payment_type: toString(source.payment_type ?? source.paymentType, key),
    fee_rate: toOptionalFiniteNumber(source.fee_rate ?? source.feeRate),
    daily_limit: toOptionalFiniteNumber(source.daily_limit ?? source.dailyLimit),
    single_min: firstNonNegativeNumber(
      source.single_min,
      source.singleMin,
      source.min_amount,
      source.minAmount,
      source.min,
    ) ?? null,
    single_max: firstNonNegativeNumber(
      source.single_max,
      source.singleMax,
      source.max_amount,
      source.maxAmount,
      source.max,
    ) ?? null,
    available: typeof source.available === "boolean" ? source.available : undefined,
  }
}

export async function getPaymentConfig(): Promise<PaymentConfig> {
  const payload = await apiGet<unknown>("/payment/config")
  const source = isRecord(payload) ? payload : {}
  return {
    enabled: toOptionalBoolean(source.enabled ?? source.payment_enabled ?? source.paymentEnabled),
    min_amount: firstNonNegativeNumber(source.min_amount, source.minAmount) ?? null,
    max_amount: firstNonNegativeNumber(source.max_amount, source.maxAmount) ?? null,
    balance_disabled: toOptionalBoolean(source.balance_disabled ?? source.balanceDisabled),
    balance_recharge_multiplier: toOptionalFiniteNumber(
      source.balance_recharge_multiplier ?? source.balanceRechargeMultiplier,
    ),
    recharge_fee_rate: toOptionalFiniteNumber(
      source.recharge_fee_rate ?? source.rechargeFeeRate,
    ),
    stripe_publishable_key: toOptionalString(
      source.stripe_publishable_key ?? source.stripePublishableKey,
    ),
  }
}

export async function getStripePaymentConfiguration(
  options: { force?: boolean } = {},
): Promise<StripePaymentConfiguration> {
  if (options.force) {
    clearPaymentConfigurationCache()
  }
  if (!options.force && stripeConfigCache && stripeConfigCache.expiresAt > Date.now()) {
    return stripeConfigCache.data
  }
  if (!options.force && stripeConfigInflight) {
    return stripeConfigInflight
  }

  const generation = paymentConfigurationCacheGeneration
  const pending = Promise.all([getPaymentConfig(), getCheckoutInfo()])
    .then(([config, checkoutInfo]) => mergeStripePaymentConfiguration(config, checkoutInfo))
    .then((data) => {
      if (generation === paymentConfigurationCacheGeneration) {
        stripeConfigCache = {
          data,
          expiresAt: Date.now() + CHECKOUT_INFO_TTL_MS,
        }
      }
      return data
    })
    .finally(() => {
      if (stripeConfigInflight === pending) {
        stripeConfigInflight = null
      }
    })

  stripeConfigInflight = pending
  return pending
}

export function clearPaymentConfigurationCache(): void {
  paymentConfigurationCacheGeneration += 1
  checkoutInfoCache = null
  checkoutInfoInflight = null
  stripeConfigCache = null
  stripeConfigInflight = null
}

export function mergeStripePaymentConfiguration(
  config: PaymentConfig,
  checkoutInfo: CheckoutInfo,
): StripePaymentConfiguration {
  const unavailable = (reason: string): StripePaymentConfiguration => ({
    available: false,
    unavailableReason: reason,
    publishableKey: "",
    minAmount: 0,
    maxAmount: null,
    feeRate: 0,
    balanceRechargeMultiplier: 0,
    balanceDisabled: config.balance_disabled === true || checkoutInfo.balance_disabled === true,
  })

  if (config.enabled !== true) {
    return unavailable(config.enabled === false ? "支付功能暂未开放" : "支付配置缺失")
  }

  const stripe = checkoutInfo.methods.stripe
  if (!stripe || stripe.available === false || stripe.payment_type !== "stripe") {
    return unavailable("Stripe 支付通道暂未开放")
  }

  const checkoutKey = checkoutInfo.stripe_publishable_key?.trim() ?? ""
  const configKey = config.stripe_publishable_key?.trim() ?? ""
  if (!checkoutKey || !configKey) {
    return unavailable("Stripe 支付公钥缺失")
  }
  if (checkoutKey !== configKey) {
    return unavailable("Stripe 支付配置不一致")
  }

  if (
    config.min_amount === null
    || config.max_amount === null
    || stripe.single_min === null
    || stripe.single_min < 0
    || stripe.single_max === null
    || stripe.single_max < 0
  ) {
    return unavailable("Stripe 支付金额配置缺失")
  }

  const minAmount = Math.max(asMinimum(config.min_amount), asMinimum(stripe.single_min))
  const maxAmount = intersectMaximums(config.max_amount, stripe.single_max)
  if (maxAmount !== null && maxAmount < minAmount) {
    return unavailable("Stripe 支付金额范围冲突")
  }

  const feeRate = config.recharge_fee_rate ?? checkoutInfo.recharge_fee_rate
  const multiplier = config.balance_recharge_multiplier
    ?? checkoutInfo.balance_recharge_multiplier
  if (
    feeRate === null
    || !Number.isFinite(feeRate)
    || feeRate < 0
    || multiplier === null
    || !Number.isFinite(multiplier)
    || multiplier <= 0
  ) {
    return unavailable("Stripe 支付费率配置缺失")
  }

  return {
    available: true,
    unavailableReason: null,
    publishableKey: checkoutKey,
    minAmount,
    maxAmount,
    feeRate,
    balanceRechargeMultiplier: multiplier,
    balanceDisabled: config.balance_disabled === true || checkoutInfo.balance_disabled === true,
  }
}

export function validateStripePaymentAmount(
  amount: number,
  config: StripePaymentConfiguration | null,
): string | null {
  if (!config) {
    return "支付配置尚未加载"
  }
  if (!config.available) {
    return config.unavailableReason ?? "Stripe 支付暂不可用"
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return "请输入有效金额"
  }
  if (amount < config.minAmount) {
    return `金额不能低于 ${formatCnyAmount(config.minAmount)}`
  }
  if (config.maxAmount !== null && amount > config.maxAmount) {
    return `金额不能高于 ${formatCnyAmount(config.maxAmount)}`
  }
  return null
}

export function formatStripeAmountLimit(config: StripePaymentConfiguration | null): string {
  if (!config?.available) {
    return config?.unavailableReason ?? "支付配置暂不可用"
  }
  if (config.maxAmount !== null) {
    return `单笔 ${formatCnyAmount(config.minAmount)} - ${formatCnyAmount(config.maxAmount)}`
  }
  if (config.minAmount > 0) {
    return `单笔最低 ${formatCnyAmount(config.minAmount)}`
  }
  return "单笔金额不限"
}

export function buildStripeOrderRequest(input: {
  amount: number
  orderType: PaymentOrderType
  planId?: number
}): CreateOrderRequest {
  return {
    amount: roundAmount(input.amount),
    payment_type: "stripe",
    order_type: input.orderType,
    ...(input.planId ? { plan_id: input.planId } : {}),
    is_mobile: false,
    return_url: STRIPE_PAYMENT_RETURN_URL,
    payment_source: "hosted_redirect",
  }
}

export function buildStripeConfirmationReturnUrl(order: CreateOrderResponse): string {
  const url = new URL(STRIPE_PAYMENT_RETURN_URL)
  url.searchParams.set("order_id", String(order.order_id))
  url.searchParams.set("out_trade_no", order.out_trade_no)
  if (order.resume_token) {
    url.searchParams.set("resume_token", order.resume_token)
  }
  url.searchParams.set("status", "success")
  return url.toString()
}

export function createOrder(req: CreateOrderRequest): Promise<CreateOrderResponse> {
  return apiPost<CreateOrderResponse>("/payment/orders", req)
}

export async function getPaymentPlans(): Promise<PaymentPlan[]> {
  const payload = await apiGet<unknown>("/payment/plans")
  const list = normalizePlansResponse(payload)

  return list
    .filter(isMaotouyingMembershipPlan)
    .sort((a, b) => {
      const aOrder = a.display_order ?? a.sort_order
      const bOrder = b.display_order ?? b.sort_order
      if (aOrder != null && bOrder != null && aOrder !== bOrder) {
        return aOrder - bOrder
      }
      return (a.validity_days ?? 0) - (b.validity_days ?? 0)
    })
}

export function getOrder(id: number): Promise<PaymentOrder> {
  return apiGet<PaymentOrder>(`/payment/orders/${id}`)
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

function normalizePlansResponse(payload: unknown): PaymentPlan[] {
  const rawItems = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.data)
      ? payload.data
      : isRecord(payload) && Array.isArray(payload.items)
        ? payload.items
        : []

  return rawItems
    .map(normalizePaymentPlan)
    .filter((plan): plan is PaymentPlan => plan !== null)
}

function normalizePaymentPlan(payload: unknown): PaymentPlan | null {
  if (!isRecord(payload)) {
    return null
  }

  const id = toFiniteNumber(payload.id, 0)
  const price = toNumber(payload.price, Number.NaN)
  const validityDays = toFiniteNumber(payload.validity_days ?? payload.validityDays, 0)
  if (id <= 0 || !Number.isFinite(price) || validityDays <= 0) {
    return null
  }

  const originalPrice = toOptionalNumber(payload.original_price ?? payload.originalPrice)
  return {
    id,
    group_id: toOptionalNumber(payload.group_id ?? payload.groupId),
    group_platform: toOptionalString(payload.group_platform ?? payload.groupPlatform),
    name: toString(payload.name, ""),
    description: toNullableString(payload.description),
    price,
    original_price: originalPrice,
    validity_days: validityDays,
    validity_unit: toOptionalString(payload.validity_unit ?? payload.validityUnit),
    features: normalizePlanFeatures(payload.features),
    product_name: toNullableString(payload.product_name ?? payload.productName),
    membership_product_key: toNullableString(
      payload.membership_product_key ?? payload.membershipProductKey,
    ),
    for_sale: typeof payload.for_sale === "boolean"
      ? payload.for_sale
      : typeof payload.forSale === "boolean"
        ? payload.forSale
        : undefined,
    sort_order: toOptionalNumber(payload.sort_order ?? payload.sortOrder),
    display_order: toOptionalNumber(payload.display_order ?? payload.displayOrder),
  }
}

function isMaotouyingMembershipPlan(plan: PaymentPlan): boolean {
  if (plan.membership_product_key) {
    return plan.membership_product_key === MEMBERSHIP_PRODUCT_KEY
  }
  const productName = (plan.product_name ?? "").toUpperCase()
  if (productName.startsWith("VIP-LAWYER")) {
    return true
  }
  const name = plan.name.toUpperCase()
  return name.includes("VIP") && name.includes("LAWYER")
}

function normalizePlanFeatures(value: unknown): string | string[] | null | undefined {
  if (typeof value === "string") {
    return value
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string")
  }
  return null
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

function firstNonNegativeNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = toNumber(value, Number.NaN)
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed
    }
  }
  return undefined
}

function toOptionalFiniteNumber(value: unknown): number | null {
  const parsed = toNumber(value, Number.NaN)
  return Number.isFinite(parsed) ? parsed : null
}

function toOptionalBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null
}

function toString(value: unknown, fallback: string): string {
  return typeof value === "string" && value ? value : fallback
}

function toOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined
}

function toNullableString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null
}

function toOptionalNumber(value: unknown): number | undefined {
  const parsed = toNumber(value, Number.NaN)
  return Number.isFinite(parsed) ? parsed : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asMinimum(value: number): number {
  return value > 0 ? value : 0
}

function intersectMaximums(...values: number[]): number | null {
  const finiteBounds = values.filter((value) => value > 0)
  return finiteBounds.length > 0 ? Math.min(...finiteBounds) : null
}

function roundAmount(value: number): number {
  return Math.round(value * 100) / 100
}

function formatCnyAmount(value: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0)
}

export function cancelOrder(id: number): Promise<{ message: string }> {
  return apiPost<{ message: string }>(`/payment/orders/${id}/cancel`, {})
}

export const paymentApi = {
  getCheckoutInfo,
  getPaymentConfig,
  getStripePaymentConfiguration,
  getPaymentPlans,
  createOrder,
  getOrder,
  listOrders,
  cancelOrder,
}
