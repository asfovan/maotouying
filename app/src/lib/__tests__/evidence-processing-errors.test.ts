import { describe, expect, it } from "vitest"
import {
  buildEvidenceOcrFailureMessage,
  isLikelySettingsErrorMessage,
} from "@/lib/evidence-processing-errors"

describe("evidence-processing-errors", () => {
  it("builds a retry-oriented message for partial OCR failures", () => {
    expect(
      buildEvidenceOcrFailureMessage({
        attemptedCount: 4,
        succeededCount: 3,
        failures: [
          {
            fileName: "合同2.jpg",
            message: "GLM-OCR 请求超时（180 秒）。请稍后重试，或先拆分较大的扫描文件。",
          },
        ],
      }),
    ).toContain("OCR 已处理 3/4 个文件，合同2.jpg 处理失败。")
  })

  it("recognizes OCR and LLM settings errors", () => {
    expect(isLikelySettingsErrorMessage("请先在设置中填写 GLM-OCR API Key。")).toBe(true)
    expect(isLikelySettingsErrorMessage("GLM-OCR 请求失败（HTTP 401）：unauthorized")).toBe(true)
    expect(isLikelySettingsErrorMessage("请先在 LLM 设置中填写自定义接口地址。")).toBe(true)
    expect(isLikelySettingsErrorMessage("MISSING_CONFIG: provider unavailable")).toBe(true)
    expect(isLikelySettingsErrorMessage("MISSING_API_KEY: temporary upstream wording")).toBe(true)
  })

  it("does not treat transient OCR request failures as settings problems", () => {
    expect(isLikelySettingsErrorMessage("GLM-OCR 请求超时（180 秒）。请稍后重试。")).toBe(false)
    expect(isLikelySettingsErrorMessage("GLM-OCR 请求失败（HTTP 502）：bad gateway")).toBe(false)
  })
})
