import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getCredential: vi.fn(),
  setCredential: vi.fn(),
  deleteCredential: vi.fn(),
}))

vi.mock("@/lib/secure-credential-store", () => mocks)

import {
  getPkulawAccessToken,
  normalizePkulawAccessToken,
  pkulawMcpCredentialKey,
  savePkulawAccessToken,
} from "@/lib/pkulaw-mcp-credential"

describe("PKULAW MCP credential", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getCredential.mockResolvedValue(null)
    mocks.setCredential.mockResolvedValue(undefined)
    mocks.deleteCredential.mockResolvedValue(undefined)
  })

  it("isolates the token by the authenticated Maotouying user id", () => {
    expect(pkulawMcpCredentialKey(7)).toBe("user.7.mcp.pkulaw.access_token")
    expect(pkulawMcpCredentialKey(8)).toBe("user.8.mcp.pkulaw.access_token")
    expect(() => pkulawMcpCredentialKey(0)).toThrow("Invalid user id")
  })

  it("stores the complete Authorization value with a canonical Bearer prefix", async () => {
    await expect(savePkulawAccessToken(7, " Bearer secret-token ")).resolves.toBe(
      "Bearer secret-token",
    )
    expect(mocks.setCredential).toHaveBeenCalledWith(
      "user.7.mcp.pkulaw.access_token",
      "Bearer secret-token",
    )
    expect(normalizePkulawAccessToken("secret-token")).toBe("Bearer secret-token")
  })

  it("accepts a copied token wrapped in Chinese quotation marks", () => {
    expect(normalizePkulawAccessToken("‘Bearer secret-token’")).toBe(
      "Bearer secret-token",
    )
  })

  it("deletes the credential when the input is cleared", async () => {
    await expect(savePkulawAccessToken(7, "  ")).resolves.toBeNull()
    expect(mocks.deleteCredential).toHaveBeenCalledWith(
      "user.7.mcp.pkulaw.access_token",
    )
    expect(mocks.setCredential).not.toHaveBeenCalled()
  })

  it("migrates an older stored bare token to the complete Authorization value", async () => {
    mocks.getCredential.mockResolvedValue("migrated-token")

    await expect(getPkulawAccessToken(7)).resolves.toBe("Bearer migrated-token")
    expect(mocks.setCredential).toHaveBeenCalledWith(
      "user.7.mcp.pkulaw.access_token",
      "Bearer migrated-token",
    )
  })

  it("rejects control characters instead of persisting an invalid header value", () => {
    expect(() => normalizePkulawAccessToken("secret\nvalue")).toThrow(
      "Access Token 格式不合法",
    )
    expect(() => normalizePkulawAccessToken("Bearer ")).toThrow(
      "Access Token 格式不合法",
    )
  })
})
