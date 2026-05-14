import { beforeEach, describe, expect, it, vi } from "vitest"
import { getPaymentPlans } from "@/lib/api/payment"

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
  })

  it("filters live VIP lawyer plans by product_name when membership_product_key is absent", async () => {
    mocks.apiGet.mockResolvedValue([
      {
        id: 2,
        name: "VIP 季卡",
        price: 149,
        validity_days: 90,
        product_name: "VIP-LAWYER-QUARTERLY",
        sort_order: 20,
      },
      {
        id: 1,
        name: "VIP 月卡",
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
})
