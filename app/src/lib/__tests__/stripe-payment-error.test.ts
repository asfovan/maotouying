import { describe, expect, it } from "vitest"
import {
  formatStripePaymentError,
  isStripePaymentAwaitingVerification,
  isStripeTestPublishableKey,
} from "@/lib/stripe-payment-error"

describe("Stripe payment error formatting", () => {
  it("explains processing errors in test mode and preserves the safe code", () => {
    expect(formatStripePaymentError({
      type: "card_error",
      code: "processing_error",
      message: "处理过程中发生了错误。",
    }, { testMode: true })).toContain("4242 4242 4242 4242")
    expect(formatStripePaymentError({
      type: "card_error",
      code: "processing_error",
    }, { testMode: true })).toContain("错误代码：processing_error")
  })

  it("uses issuer decline details when Stripe provides them", () => {
    expect(formatStripePaymentError({
      type: "card_error",
      code: "card_declined",
      decline_code: "insufficient_funds",
    }, { testMode: false })).toContain("余额或可用额度不足")
  })

  it("distinguishes live mode from test mode card declines", () => {
    expect(formatStripePaymentError({
      type: "card_error",
      code: "card_declined",
    }, { testMode: false })).toContain("正式模式不能使用 Stripe 测试卡")
  })

  it("never exposes client secrets from an unexpected error message", () => {
    const message = formatStripePaymentError({
      type: "invalid_request_error",
      message: "pi_example_secret_sensitive",
    }, { testMode: true })
    expect(message).not.toContain("_secret_")
  })

  it("detects Stripe mode from the publishable key", () => {
    expect(isStripeTestPublishableKey("pk_test_example")).toBe(true)
    expect(isStripeTestPublishableKey("pk_live_example")).toBe(false)
  })

  it("sends succeeded or processing unexpected states to trusted order verification", () => {
    const succeeded = {
      type: "invalid_request_error",
      code: "payment_intent_unexpected_state",
      payment_intent: { status: "succeeded" },
    }
    const processing = {
      type: "invalid_request_error",
      code: "payment_intent_unexpected_state",
      payment_intent: { status: "processing" },
    }

    expect(isStripePaymentAwaitingVerification(succeeded)).toBe(true)
    expect(isStripePaymentAwaitingVerification(processing)).toBe(true)
    expect(formatStripePaymentError(succeeded, { testMode: true })).toContain("不要重复付款")
    expect(formatStripePaymentError(succeeded, { testMode: true })).toContain("Stripe 状态：succeeded")
  })

  it("does not treat canceled unexpected states as submitted payments", () => {
    const canceled = {
      type: "invalid_request_error",
      code: "payment_intent_unexpected_state",
      payment_intent: { status: "canceled" },
    }

    expect(isStripePaymentAwaitingVerification(canceled)).toBe(false)
    expect(formatStripePaymentError(canceled, { testMode: true })).toContain("已取消")
  })
})
