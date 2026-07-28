import { describe, expect, it } from "vitest"
import { hasRechargeDialogContent } from "@/components/account/dialogs/recharge-dialog-state"

describe("recharge dialog visibility", () => {
  it("never opens an empty shell while creating or missing an order", () => {
    expect(hasRechargeDialogContent("creating", false)).toBe(false)
    expect(hasRechargeDialogContent("waiting", false)).toBe(false)
    expect(hasRechargeDialogContent("success", false)).toBe(false)
  })

  it("opens only stages that have complete visible content", () => {
    expect(hasRechargeDialogContent("waiting", true)).toBe(true)
    expect(hasRechargeDialogContent("success", true)).toBe(true)
    expect(hasRechargeDialogContent("timeout", false)).toBe(true)
  })
})
