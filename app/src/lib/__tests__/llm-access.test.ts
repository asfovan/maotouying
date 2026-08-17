import { afterEach, describe, expect, it } from "vitest"
import { assertLlmAccess, getLlmAccessDecision } from "@/lib/llm-access"
import { useAuthStore } from "@/stores/auth-store"

describe("LLM login access", () => {
  afterEach(() => {
    useAuthStore.setState({ status: "unauthenticated", user: null })
  })

  it("allows every authenticated account", () => {
    useAuthStore.setState({
      status: "authenticated",
      user: { id: 7, email: "user@example.com", username: "user" },
    })
    expect(getLlmAccessDecision()).toEqual({
      allowed: true,
      reason: "authenticated",
    })
    expect(() => assertLlmAccess()).not.toThrow()
  })

  it("rejects calls without a current authenticated user", () => {
    useAuthStore.setState({ status: "unauthenticated", user: null })
    expect(getLlmAccessDecision()).toMatchObject({
      allowed: false,
      reason: "login-required",
    })
    expect(() => assertLlmAccess()).toThrow(expect.objectContaining({
      code: "LOGIN_REQUIRED",
      title: "需要登录",
    }))
  })
})
