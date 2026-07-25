import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { retryAccountRefresh } from "@/lib/account-profile-refresh"

describe("account profile retry policy", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("retries 429 and 5xx responses for three total attempts", async () => {
    vi.useFakeTimers()
    const operation = vi.fn()
      .mockRejectedValueOnce(new ApiError({
        status: 429,
        code: "RATE_LIMIT_EXCEEDED",
        message: "rate limited",
      }))
      .mockRejectedValueOnce(new ApiError({
        status: 503,
        code: "UPSTREAM_FAILURE",
        message: "unavailable",
      }))
      .mockResolvedValueOnce("ok")

    const result = retryAccountRefresh(operation)
    await vi.runAllTimersAsync()
    await expect(result).resolves.toBe("ok")
    expect(operation).toHaveBeenCalledTimes(3)
  })

  it("does not retry a non-transient 4xx response", async () => {
    const operation = vi.fn().mockRejectedValue(new ApiError({
      status: 400,
      code: "INVALID_REQUEST",
      message: "invalid",
    }))

    await expect(retryAccountRefresh(operation)).rejects.toMatchObject({ status: 400 })
    expect(operation).toHaveBeenCalledTimes(1)
  })
})
