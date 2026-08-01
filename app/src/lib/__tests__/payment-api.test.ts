import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  STRIPE_PAYMENT_RETURN_URL,
  buildStripeOrderRequest,
  clearPaymentConfigurationCache,
  formatStripeAmountLimit,
  getOrder,
  getPaymentPlans,
  getStripePaymentConfiguration,
  listOrders,
  mergeStripePaymentConfiguration,
  validateStripePaymentAmount,
  type CheckoutInfo,
  type PaymentConfig,
} from "@/lib/api/payment"
import { formatPaymentType } from "@/components/account/format"

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

vi.mock("@/lib/api-client", () => ({
  apiGet: mocks.apiGet,
  apiPost: mocks.apiPost,
}))

describe("payment api helpers", () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    clearPaymentConfigurationCache()
  })

  it("filters 猫头鹰会员 plans by the legacy product key when membership_product_key is absent", async () => {
    mocks.apiGet.mockResolvedValue([
      {
        id: 2,
        name: "猫头鹰会员季卡",
        price: 149,
        validity_days: 90,
        product_name: "VIP-LAWYER-QUARTERLY",
        sort_order: 20,
      },
      {
        id: 1,
        name: "猫头鹰会员月卡",
        price: 59,
        validity_days: 30,
        product_name: "VIP-LAWYER-MONTHLY",
        sort_order: 10,
      },
      {
        id: 9,
        name: "医疗会员",
        price: 99,
        validity_days: 30,
        product_name: "VIP-DOCTOR-MONTHLY",
        sort_order: 5,
      },
    ])

    const plans = await getPaymentPlans()

    expect(plans.map((plan) => plan.id)).toEqual([1, 2])
    expect(mocks.apiGet).toHaveBeenCalledWith("/payment/plans")
  })

  it("prefers membership_product_key and sorts by display_order when present", async () => {
    mocks.apiGet.mockResolvedValue([
      {
        id: 3,
        name: "年度",
        price: 499,
        validity_days: 365,
        membership_product_key: "lawyer",
        display_order: 30,
      },
      {
        id: 4,
        name: "其它",
        price: 499,
        validity_days: 365,
        membership_product_key: "doctor",
        display_order: 1,
      },
      {
        id: 1,
        name: "月度",
        price: 59,
        validity_days: 30,
        membership_product_key: "lawyer",
        display_order: 10,
      },
    ])

    const plans = await getPaymentPlans()

    expect(plans.map((plan) => plan.id)).toEqual([1, 3])
  })

  it("intersects the global and Stripe amount limits and treats zero maximum as unlimited", () => {
    const merged = mergeStripePaymentConfiguration(
      paymentConfig({ min_amount: 50, max_amount: 0 }),
      checkoutInfo({ single_min: 20, single_max: 0 }),
    )

    expect(merged).toMatchObject({
      available: true,
      minAmount: 50,
      maxAmount: null,
      publishableKey: "pk_test_same",
    })
    expect(formatStripeAmountLimit(merged)).toBe("单笔最低 ¥50.00")
    expect(validateStripePaymentAmount(49.99, merged)).toContain("¥50.00")
    expect(validateStripePaymentAmount(50, merged)).toBeNull()
    expect(validateStripePaymentAmount(50_000, merged)).toBeNull()
  })

  it("loads both payment endpoints and ignores the legacy enabled-payment-types string", async () => {
    mocks.apiGet.mockImplementation(async (path: string) => {
      if (path === "/payment/config") {
        return {
          ...paymentConfig(),
          enabled_payment_types: ["easypay", "stripe"],
        }
      }
      if (path === "/payment/checkout-info") {
        return checkoutInfo()
      }
      throw new Error(`unexpected path: ${path}`)
    })

    const config = await getStripePaymentConfiguration({ force: true })

    expect(config.available).toBe(true)
    expect(mocks.apiGet).toHaveBeenCalledWith("/payment/config")
    expect(mocks.apiGet).toHaveBeenCalledWith("/payment/checkout-info")
  })

  it("does not let an invalidated account request overwrite the current payment cache", async () => {
    const firstConfig = deferred<PaymentConfig>()
    const firstCheckout = deferred<CheckoutInfo>()
    const secondConfig = deferred<PaymentConfig>()
    const secondCheckout = deferred<CheckoutInfo>()
    const configRequests = [firstConfig.promise, secondConfig.promise]
    const checkoutRequests = [firstCheckout.promise, secondCheckout.promise]

    mocks.apiGet.mockImplementation((path: string) => {
      if (path === "/payment/config") {
        const next = configRequests.shift()
        if (next) return next
      }
      if (path === "/payment/checkout-info") {
        const next = checkoutRequests.shift()
        if (next) return next
      }
      throw new Error(`unexpected path: ${path}`)
    })

    const staleRequest = getStripePaymentConfiguration()
    clearPaymentConfigurationCache()
    const currentRequest = getStripePaymentConfiguration()

    secondConfig.resolve(paymentConfig({ min_amount: 100 }))
    secondCheckout.resolve(checkoutInfo({ single_min: 100 }))
    expect((await currentRequest).minAmount).toBe(100)

    firstConfig.resolve(paymentConfig({ min_amount: 50 }))
    firstCheckout.resolve(checkoutInfo({ single_min: 50 }))
    expect((await staleRequest).minAmount).toBe(50)

    expect((await getStripePaymentConfiguration()).minAmount).toBe(100)
    expect(mocks.apiGet).toHaveBeenCalledTimes(4)
  })

  it("uses the narrowest finite maximum and validates both boundaries", () => {
    const merged = mergeStripePaymentConfiguration(
      paymentConfig({ min_amount: 10, max_amount: 1000 }),
      checkoutInfo({ single_min: 50, single_max: 500 }),
    )

    expect(merged.minAmount).toBe(50)
    expect(merged.maxAmount).toBe(500)
    expect(validateStripePaymentAmount(50, merged)).toBeNull()
    expect(validateStripePaymentAmount(500, merged)).toBeNull()
    expect(validateStripePaymentAmount(500.01, merged)).toContain("¥500.00")
  })

  it("disables ordering when Stripe is missing or the amount range conflicts", () => {
    const missing = mergeStripePaymentConfiguration(
      paymentConfig(),
      { ...checkoutInfo(), methods: {} },
    )
    const conflict = mergeStripePaymentConfiguration(
      paymentConfig({ min_amount: 100, max_amount: 200 }),
      checkoutInfo({ single_min: 300, single_max: 400 }),
    )

    expect(missing.available).toBe(false)
    expect(missing.unavailableReason).toContain("暂未开放")
    expect(conflict.available).toBe(false)
    expect(conflict.unavailableReason).toContain("冲突")
  })

  it("disables ordering when either Stripe publishable key is missing or mismatched", () => {
    const missing = mergeStripePaymentConfiguration(
      paymentConfig({ stripe_publishable_key: undefined }),
      checkoutInfo(),
    )
    const mismatch = mergeStripePaymentConfiguration(
      paymentConfig({ stripe_publishable_key: "pk_test_a" }),
      { ...checkoutInfo(), stripe_publishable_key: "pk_test_b" },
    )

    expect(missing.available).toBe(false)
    expect(mismatch.available).toBe(false)
  })

  it("builds Stripe orders with the canonical Fengniao payment result URL", () => {
    expect(buildStripeOrderRequest({
      amount: 50.129,
      orderType: "balance",
    })).toEqual({
      amount: 50.13,
      payment_type: "stripe",
      order_type: "balance",
      is_mobile: false,
      return_url: STRIPE_PAYMENT_RETURN_URL,
      payment_source: "hosted_redirect",
    })
    expect(formatPaymentType("stripe")).toBe("Stripe")
  })

  it("refreshes a pending order through the read-only order endpoint", async () => {
    const pendingOrder = {
      id: 18,
      user_id: 7,
      amount: 50,
      pay_amount: 50,
      fee_rate: 0,
      status: "PENDING",
      out_trade_no: "MTY-STRIPE-18",
      payment_type: "stripe",
      order_type: "balance",
      created_at: "2026-07-28T10:00:00Z",
      expires_at: "2026-07-28T10:30:00Z",
    }
    mocks.apiGet.mockResolvedValue(pendingOrder)

    await expect(getOrder(18)).resolves.toEqual(pendingOrder)
    expect(mocks.apiGet).toHaveBeenCalledWith("/payment/orders/18")
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it("requests and normalizes a specific order page", async () => {
    mocks.apiGet.mockResolvedValue({
      items: [{ id: 11, status: "PAID" }],
      total: 24,
      page: 2,
      page_size: 10,
    })

    const result = await listOrders({ page: 2, page_size: 10 })

    expect(mocks.apiGet).toHaveBeenCalledWith("/payment/orders/my", {
      page: 2,
      page_size: 10,
    })
    expect(result).toMatchObject({ total: 24, page: 2, page_size: 10 })
    expect(result.items).toHaveLength(1)
  })
})

function paymentConfig(overrides: Partial<PaymentConfig> = {}): PaymentConfig {
  return {
    enabled: true,
    min_amount: 50,
    max_amount: 0,
    balance_disabled: false,
    balance_recharge_multiplier: 1,
    recharge_fee_rate: 0.03,
    stripe_publishable_key: "pk_test_same",
    ...overrides,
  }
}

function checkoutInfo(
  stripeOverrides: Partial<CheckoutInfo["methods"][string]> = {},
): CheckoutInfo {
  return {
    methods: {
      stripe: {
        payment_type: "stripe",
        fee_rate: 0.03,
        daily_limit: 0,
        single_min: 50,
        single_max: 0,
        ...stripeOverrides,
      },
    },
    global_min: 0,
    global_max: 0,
    balance_recharge_multiplier: 1,
    recharge_fee_rate: 0.03,
    balance_disabled: false,
    stripe_publishable_key: "pk_test_same",
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, resolve, reject }
}
