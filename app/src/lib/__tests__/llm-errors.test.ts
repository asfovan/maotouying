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
    expect(friendlyChatErrorMessage("HTTP 401: Unauthorized")).toBe("HTTP 401: Unauthorized")
    expect(friendlyChatErrorMessage("Network error")).toBe("Network error")
  })

  it("does not match 503 errors that are not 'no available accounts'", () => {
    const raw = "HTTP 503: Service Unavailable — gateway timeout"
    expect(friendlyChatErrorMessage(raw)).toBe(raw)
  })
})
