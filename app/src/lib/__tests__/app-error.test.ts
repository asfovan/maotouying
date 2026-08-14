import { describe, expect, it } from "vitest"
import {
  formatAppErrorDetail,
  isAbortError,
  RUST_ERROR_CODES,
  toAppError,
} from "@/lib/app-error"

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
    expect(toAppError("PKULAW_CANCELLED: 操作已取消").code).toBe("ABORTED")
  })

  it("recognizes every declared Rust IPC error code without leaking prefixes", () => {
    for (const code of RUST_ERROR_CODES) {
      const error = toAppError(`${code}: 可展示详情`)
      expect(error.code, code).not.toBe("UNKNOWN")
      if (code === "ABORTED" || code === "PKULAW_CANCELLED") {
        expect(error.code, code).toBe("ABORTED")
      } else {
        expect(error.detail, code).toBe("可展示详情")
      }
    }
  })

  it("strips unknown runtime prefixes and hint syntax before fallback display", () => {
    const error = toAppError("FUTURE_RUNTIME_CODE: 可展示详情 || hint: 可执行建议")
    expect(error.code).toBe("UNKNOWN")
    expect(error.detail).toBe("可展示详情")
    expect(error.hint).toBe("可执行建议")
  })

  it("does not treat a real error containing ABORTED in its body as cancellation", () => {
    expect(isAbortError(new Error("正文中出现 ABORTED 字样但读取失败"))).toBe(false)
  })
})
