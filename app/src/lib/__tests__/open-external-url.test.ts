import { describe, expect, it } from "vitest"
import { isSafeExternalUrl } from "@/lib/open-external-url"

describe("isSafeExternalUrl", () => {
  it.each(["https://zhenguo.ai", "https://example.com/path?q=1"])("allows %s", (url) => {
    expect(isSafeExternalUrl(url)).toBe(true)
  })

  it.each(["http://example.com", "file:///etc/passwd", "javascript:alert(1)", "mailto:test@example.com", "/relative"])(
    "rejects %s",
    (url) => {
      expect(isSafeExternalUrl(url)).toBe(false)
    },
  )
})
