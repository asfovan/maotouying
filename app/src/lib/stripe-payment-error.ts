import type { StripeError } from "@stripe/stripe-js"

type StripePaymentErrorOptions = {
  testMode: boolean
}

export type StripePaymentIntentStatus = NonNullable<StripeError["payment_intent"]>["status"]

type StripeErrorFields = Pick<StripeError, "type" | "code" | "decline_code" | "message"> & {
  paymentIntentStatus?: StripePaymentIntentStatus
}

const SAFE_ERROR_TOKEN = /^[A-Za-z0-9_]{1,80}$/
const GENERIC_PROCESSING_MESSAGES = new Set([
  "处理过程中发生了错误。",
  "处理过程中发生了错误",
  "An error occurred while processing your request.",
  "An error occurred while processing your card. Try again in a little while.",
])

export function formatStripePaymentError(
  value: unknown,
  options: StripePaymentErrorOptions,
): string {
  const error = readStripeError(value)
  const code = safeErrorToken(error.code)
  const declineCode = safeErrorToken(error.decline_code)
  const type = safeErrorToken(error.type)
  const diagnostics = [
    code ? `错误代码：${code}` : null,
    declineCode ? `拒绝原因：${declineCode}` : null,
    !code && !declineCode && type ? `错误类型：${type}` : null,
    error.paymentIntentStatus ? `Stripe 状态：${error.paymentIntentStatus}` : null,
  ].filter(Boolean).join("；")

  const message = messageForStripeError(error, options)
  return diagnostics ? `${message}（${diagnostics}）` : message
}

export function isStripeTestPublishableKey(publishableKey: string): boolean {
  return publishableKey.startsWith("pk_test_")
}

export function isStripePaymentAwaitingVerification(value: unknown): boolean {
  const error = readStripeError(value)
  return error.code === "payment_intent_unexpected_state"
    && (
      error.paymentIntentStatus === "processing"
      || error.paymentIntentStatus === "requires_capture"
      || error.paymentIntentStatus === "succeeded"
    )
}

function messageForStripeError(
  error: Partial<StripeErrorFields>,
  options: StripePaymentErrorOptions,
): string {
  switch (error.decline_code) {
    case "insufficient_funds":
      return "银行卡余额或可用额度不足，请更换银行卡或联系发卡行"
    case "incorrect_cvc":
      return "银行卡安全码不正确，请检查后重试"
    case "expired_card":
      return "银行卡已过期，请更换银行卡"
    case "lost_card":
    case "stolen_card":
    case "restricted_card":
    case "security_violation":
      return "发卡行拒绝了这张银行卡，请更换银行卡或联系发卡行"
    case "try_again_later":
      return "发卡行暂时无法处理付款，请稍后重试"
    case "generic_decline":
    case "do_not_honor":
      return "发卡行拒绝了本次付款，请更换银行卡或联系发卡行"
  }

  switch (error.code) {
    case "card_declined":
      return options.testMode
        ? "测试卡被拒绝。请使用 Stripe 成功测试卡 4242 4242 4242 4242、任意未来有效期和任意 CVC"
        : "银行卡被拒绝；正式模式不能使用 Stripe 测试卡，请更换银行卡或联系发卡行"
    case "processing_error":
      return options.testMode
        ? "Stripe 未能处理这次测试支付。请使用成功测试卡 4242 4242 4242 4242；部分测试卡会被设计为故意触发此错误"
        : "Stripe 或发卡行未能处理这次付款，请稍后重试或更换银行卡"
    case "incorrect_number":
      return "银行卡号不正确，请检查后重试"
    case "incorrect_cvc":
      return "银行卡安全码不正确，请检查后重试"
    case "expired_card":
      return "银行卡已过期，请更换银行卡"
    case "authentication_required":
    case "payment_intent_authentication_failure":
      return "银行卡身份验证未完成或失败，请重新验证或更换银行卡"
    case "payment_intent_unexpected_state":
      switch (error.paymentIntentStatus) {
        case "succeeded":
          return "Stripe 显示该订单已支付，请返回主窗口等待到账状态刷新；不要重复付款"
        case "processing":
          return "Stripe 正在处理该订单，请返回主窗口等待状态刷新；不要重复付款"
        case "requires_capture":
          return "Stripe 已完成支付授权，请返回主窗口等待订单状态刷新；不要重复付款"
        case "canceled":
          return "该 Stripe 支付订单已取消，不能继续付款，请重新创建订单"
        case "requires_action":
          return "该订单仍需完成银行卡身份验证，请重新打开支付窗口后继续"
        case "requires_payment_method":
          return "该订单需要重新选择支付方式，请重新打开支付窗口；如仍失败，请重新创建订单"
        case "requires_confirmation":
          return "支付页面状态已过期，请重新打开支付窗口后再确认"
        default:
          return "该支付订单的状态已变化，请返回主窗口刷新状态；如仍未支付，请重新创建订单"
      }
  }

  switch (error.type) {
    case "api_connection_error":
      return "无法连接 Stripe，请检查网络后重试"
    case "api_error":
      return "Stripe 服务暂时无法处理付款，请稍后重试"
    case "authentication_error":
      return "Stripe 支付密钥或运行模式配置不匹配，请检查蜂鸟 Stripe 实例"
    case "idempotency_error":
      return "Stripe 检测到重复但参数不一致的支付请求，请重新创建订单"
    case "invalid_request_error":
      return "Stripe 订单参数或支付方式配置无效，请检查 Stripe 后台和蜂鸟实例配置"
    case "rate_limit_error":
      return "支付尝试过于频繁，请稍后再试"
    case "validation_error":
      return "支付信息不完整或格式不正确，请检查后重试"
    case "card_error":
      return "银行卡未能完成付款，请检查卡信息、可用额度或更换银行卡"
  }

  const safeMessage = safeStripeMessage(error.message)
  if (safeMessage && !GENERIC_PROCESSING_MESSAGES.has(safeMessage)) {
    return safeMessage
  }
  return "Stripe 未提供更具体的失败原因，请根据错误代码检查 Stripe 后台记录"
}

function readStripeError(value: unknown): Partial<StripeErrorFields> {
  if (!value || typeof value !== "object") {
    return typeof value === "string" ? { message: value } : {}
  }
  const source = value as Record<string, unknown>
  const paymentIntent = source.payment_intent && typeof source.payment_intent === "object"
    ? source.payment_intent as Record<string, unknown>
    : null
  return {
    type: readString(source.type) as StripeErrorFields["type"] | undefined,
    code: readString(source.code),
    decline_code: readString(source.decline_code),
    message: readString(source.message),
    paymentIntentStatus: readPaymentIntentStatus(paymentIntent?.status),
  }
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined
}

function readPaymentIntentStatus(value: unknown): StripePaymentIntentStatus | undefined {
  switch (value) {
    case "requires_payment_method":
    case "requires_confirmation":
    case "requires_action":
    case "processing":
    case "requires_capture":
    case "canceled":
    case "succeeded":
      return value
    default:
      return undefined
  }
}

function safeErrorToken(value: string | undefined): string | null {
  return value && SAFE_ERROR_TOKEN.test(value) ? value : null
}

function safeStripeMessage(value: string | undefined): string | null {
  if (!value || value.includes("_secret_")) {
    return null
  }
  return value.replace(/\s+/g, " ").trim().slice(0, 180) || null
}
