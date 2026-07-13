import { beforeEach, describe, expect, it } from "vitest"

import { useToolBudgetDialogStore } from "@/stores/tool-budget-dialog-store"

describe("tool-budget-dialog-store", () => {
  beforeEach(() => {
    useToolBudgetDialogStore.getState().close()
  })

  it("opens with the tool hard limit", () => {
    useToolBudgetDialogStore.getState().show(15)

    expect(useToolBudgetDialogStore.getState().hardLimit).toBe(15)
  })

  it("replaces the limit when triggered again", () => {
    useToolBudgetDialogStore.getState().show(10)
    useToolBudgetDialogStore.getState().show(15)

    expect(useToolBudgetDialogStore.getState().hardLimit).toBe(15)
  })

  it("closes the dialog", () => {
    useToolBudgetDialogStore.getState().show(15)
    useToolBudgetDialogStore.getState().close()

    expect(useToolBudgetDialogStore.getState().hardLimit).toBeNull()
  })
})
