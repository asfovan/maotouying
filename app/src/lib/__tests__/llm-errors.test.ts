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
    expect(friendlyChatErrorMessage(raw)).toBe(
      "LLM 服务暂时不可用,请稍后重试（上游返回：HTTP 503 · gateway timeout）",
    )
  })

  it.each([
    "UPSTREAM_FAILURE: LLM 流式响应传输中断，请重试。",
    "UPSTREAM_FAILURE: LLM 流式响应读取超时，请重试。",
    "UPSTREAM_FAILURE: 无法连接到 LLM 服务，请检查网络后重试。",
    "UPSTREAM_FAILURE: LLM 请求超时，请重试。",
  ])("maps Rust transport wording without leaking its machine prefix: %s", (raw) => {
    const message = friendlyChatErrorMessage(raw)
    expect(message).toBe("LLM 连接中断,请重试")
    expect(message).not.toContain("UPSTREAM_FAILURE")
  })

  it("strips the upstream machine prefix from otherwise unknown errors", () => {
    expect(friendlyChatErrorMessage("UPSTREAM_FAILURE: 自定义上游错误")).toBe("自定义上游错误")
  })

  it("extracts structured upstream error fields for diagnostics", () => {
    const raw = 'HTTP 500: Internal Server Error — {"error":{"message":"upstream processing failed","type":"api_error","code":"model_error"},"request_id":"req_123"}'

    expect(friendlyChatErrorMessage(raw)).toBe(
      "LLM 服务暂时不可用,请稍后重试（上游返回：HTTP 500 · upstream processing failed · type=api_error · code=model_error · request_id=req_123）",
    )
  })

  it("redacts common credentials from upstream details", () => {
    const raw = 'HTTP 500: Internal Server Error — {"error":{"message":"failed with Bearer secret-token and api_key=sk-abcdefghijk"}}'
    const message = friendlyChatErrorMessage(raw)

    expect(message).toContain("Bearer [已隐藏]")
    expect(message).toContain("api_key=[已隐藏]")
    expect(message).not.toContain("secret-token")
    expect(message).not.toContain("sk-abcdefghijk")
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
