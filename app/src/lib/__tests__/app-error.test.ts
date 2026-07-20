import { describe, expect, it } from "vitest"
import { formatAppErrorDetail, toAppError } from "@/lib/app-error"

describe("app-error", () => {
  it("keeps mapped ApiError messages while using an account-specific title", () => {
    const appError = toAppError({
      name: "ApiError",
      code: "INVALID_CREDENTIALS",
      message: "invalid credentials",
    })

    expect(appError.code).toBe("MISSING_CONFIG")
    expect(appError.title).toBe("账号操作失败")
    expect(appError.detail).toBe("邮箱或密码错误")
  })

  it("does not treat business messages containing canceled as aborts", () => {
    const appError = toAppError(new Error("订单已取消，无法继续支付。"))

    expect(appError.code).not.toBe("ABORTED")
    expect(appError.detail).toContain("订单已取消")
  })

  it("formats coded details without exposing the code prefix", () => {
    const appError = toAppError("FILE_IO: 读取文件失败 || hint: 请检查文件权限。")

    expect(appError.code).toBe("FILE_IO")
    expect(formatAppErrorDetail(appError)).toBe("读取文件失败（请检查文件权限。）")
  })

  it("removes Windows verbatim prefixes from coded error details", () => {
    const appError = toAppError(
      "FILE_EXISTS: 目标目录已存在：'\\\\?\\F:\\mycase\\王五的纠纷'",
    )

    expect(appError.code).toBe("FILE_EXISTS")
    expect(appError.detail).toBe("目标目录已存在：'F:\\mycase\\王五的纠纷'")
  })

  it("still treats explicit abort messages as canceled operations", () => {
    expect(toAppError("操作已取消。").code).toBe("ABORTED")
    expect(toAppError("ABORTED: aborted").code).toBe("ABORTED")
  })
})
