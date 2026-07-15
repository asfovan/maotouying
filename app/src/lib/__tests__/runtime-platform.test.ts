import { describe, expect, it } from "vitest"
import { normalizeRuntimePlatform, shouldEmbedPdfInWebview } from "@/lib/runtime-platform"

describe("runtime-platform", () => {
  it("normalizes supported desktop targets", () => {
    expect(normalizeRuntimePlatform("macos")).toBe("macos")
    expect(normalizeRuntimePlatform("WINDOWS")).toBe("windows")
    expect(normalizeRuntimePlatform("freebsd")).toBe("unknown")
  })

  it("never mounts the native PDF plugin on macOS or before detection", () => {
    expect(shouldEmbedPdfInWebview("macos")).toBe(false)
    expect(shouldEmbedPdfInWebview("unknown")).toBe(false)
    expect(shouldEmbedPdfInWebview(null)).toBe(false)
    expect(shouldEmbedPdfInWebview("windows")).toBe(true)
  })
})
