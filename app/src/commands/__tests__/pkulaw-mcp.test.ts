import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}))

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}))

import {
  cancelPkulawMcpProbe,
  listPkulawMcpServices,
  probePkulawMcp,
} from "@/commands/pkulaw-mcp"
import { stopAuthenticationRuntime } from "@/lib/auth-runtime"

describe("PKULAW MCP commands", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("uses the fixed service-list command without accepting a URL", async () => {
    mocks.invoke.mockResolvedValueOnce([])

    await expect(listPkulawMcpServices()).resolves.toEqual([])
    expect(mocks.invoke).toHaveBeenCalledWith("list_pkulaw_mcp_services")
  })

  it("passes the token only inside the probe request and exposes cancellation", async () => {
    const report = {
      requestId: "request-1",
      status: "unavailable",
      durationMs: 1,
      services: [],
    }
    mocks.invoke.mockResolvedValueOnce(report).mockResolvedValueOnce(undefined)

    await expect(
      probePkulawMcp({ requestId: "request-1", accessToken: "secret" }),
    ).resolves.toEqual(report)
    await expect(cancelPkulawMcpProbe("request-1")).resolves.toBeUndefined()

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "probe_pkulaw_mcp", {
      request: { requestId: "request-1", accessToken: "secret" },
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "cancel_pkulaw_mcp_probe", {
      requestId: "request-1",
    })
  })

  it("cancels an active probe when the authentication runtime stops", async () => {
    let resolveProbe: ((value: unknown) => void) | undefined
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "probe_pkulaw_mcp") {
        return new Promise((resolve) => {
          resolveProbe = resolve
        })
      }
      return Promise.resolve(undefined)
    })

    const pending = probePkulawMcp({
      requestId: "request-auth-change",
      accessToken: "secret",
    })
    stopAuthenticationRuntime()

    await vi.waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("cancel_pkulaw_mcp_probe", {
        requestId: "request-auth-change",
      })
    })

    resolveProbe?.({
      requestId: "request-auth-change",
      status: "unavailable",
      durationMs: 1,
      services: [],
    })
    await pending
  })
})
