import { beforeEach, describe, expect, it, vi } from "vitest"

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}))

vi.mock("sonner", () => ({
  toast: toastMocks,
}))

import { createAppError } from "@/lib/app-error"
import { showErrorToast, showToast } from "@/stores/toast-store"

describe("toast-store Sonner compatibility", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(["success", "error", "info", "warning"] as const)(
    "keeps the %s showToast variant and duration",
    (variant) => {
      showToast("提示内容", variant)

      expect(toastMocks[variant]).toHaveBeenCalledWith("提示内容", {
        duration: 3000,
      })
    },
  )

  it("allows important confirmations to remain visible longer", () => {
    showToast("支付成功", "success", 8000)

    expect(toastMocks.success).toHaveBeenCalledWith("支付成功", {
      duration: 8000,
    })
  })

  it("keeps AppError title, detail, hint, category icon, and duration", () => {
    const error = createAppError("FILE_IO", "读取失败", {
      hint: "请检查权限",
    })

    expect(showErrorToast(error, { operation: "导入" })).toBe(error)
    expect(toastMocks.error).toHaveBeenCalledWith(
      "导入失败：文件读取失败",
      expect.objectContaining({
        description: "读取失败\n请检查权限",
        duration: 6000,
        icon: expect.anything(),
      }),
    )
  })

  it("keeps ABORTED and silent errors out of Sonner", () => {
    expect(showErrorToast(createAppError("ABORTED", "aborted"))).toBeNull()

    const silent = createAppError("MISSING_CONFIG", "仅用于控制流", {
      silent: true,
    })
    expect(showErrorToast(silent)).toBe(silent)
    expect(toastMocks.error).not.toHaveBeenCalled()
  })
})
