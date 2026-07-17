import { describe, expect, it } from "vitest"

import {
  DEFAULT_BAIDU_OCR_SETTINGS,
  getBaiduOcrBackendId,
  getBaiduOcrCompatibilityBackendId,
  normalizeBaiduOcrSettings,
} from "@/lib/ocr-providers"

describe("Baidu OCR settings", () => {
  it("defaults to document parsing with empty credentials", () => {
    expect(normalizeBaiduOcrSettings(null)).toEqual(DEFAULT_BAIDU_OCR_SETTINGS)
  })

  it("preserves credentials but normalizes an unknown mode", () => {
    expect(normalizeBaiduOcrSettings({
      apiKey: "ak",
      secretKey: "sk",
      mode: "unknown",
    })).toEqual({
      apiKey: "ak",
      secretKey: "sk",
      mode: "document_parse",
    })
  })

  it("builds stable cache backend identifiers", () => {
    expect(getBaiduOcrBackendId("accurate_basic")).toBe("baidu:accurate_basic")
    expect(getBaiduOcrCompatibilityBackendId("accurate_basic"))
      .toBe("baidu:accurate_basic+document_parse")
  })
})
