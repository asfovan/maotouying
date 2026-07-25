import { describe, expect, it } from "vitest"
import { friendlyChatErrorMessage } from "@/lib/llm-errors"

describe("friendlyChatErrorMessage", () => {
  it("maps the upstream 'no available accounts' 503 to a friendly notice", () => {
    const raw =
      'HTTP 503: Service Unavailable — {"error":{"message":"No available accounts: no available accounts","type":"api_error"},"type":"error"}'
    expect(friendlyChatErrorMessage(raw)).toBe(
      "当前模型已达负载上限，请稍后重试或联系客服。",
    )
  })

  it("matches the pattern case-insensitively and with extra whitespace", () => {
    const raw = "HTTP  503 something No Available Accounts: ..."
    expect(friendlyChatErrorMessage(raw)).toMatch(/当前模型已达负载上限/)
  })

  it("passes through unrelated errors unchanged", () => {
    expect(friendlyChatErrorMessage("Unexpected parser failure")).toBe("Unexpected parser failure")
  })

  it("maps common stream and upstream failures to friendly Chinese messages", () => {
    expect(friendlyChatErrorMessage("HTTP 401: Unauthorized")).toBe(
      "LLM 鉴权失败,请重新登录或同步 API Key 后重试",
    )
    expect(friendlyChatErrorMessage("Network error")).toBe("LLM 连接中断,请重试")
    const raw = "HTTP 503: Service Unavailable — gateway timeout"
    expect(friendlyChatErrorMessage(raw)).toBe("LLM 服务暂时不可用,请稍后重试")
  })

  it("maps remote key rotation messages consistently", () => {
    expect(friendlyChatErrorMessage("API Key 已在其他设备更新,请重新发送")).toBe(
      "API Key 已在其他设备更新,已自动同步,请重新发送",
    )
  })

  it("maps gateway balance errors to the unified recharge instruction", () => {
    const raw = "HTTP 402: Payment Required — {\"code\":\"INSUFFICIENT_BALANCE\"}"
    expect(friendlyChatErrorMessage(raw)).toBe("榛果API 可用余额不足，请先充值")
  })
})
