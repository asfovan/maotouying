import { describe, expect, it } from "vitest"
import { compareVersions, isBelowMinVersion } from "@/lib/version-compare"

describe("version-compare", () => {
  it("compares semantic versions by major, minor, and patch", () => {
    expect(compareVersions("0.1.0", "0.1.1")).toBe(-1)
    expect(compareVersions("0.2.0", "0.1.9")).toBe(1)
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0)
  })

  it("ignores prerelease and build metadata suffixes", () => {
    expect(compareVersions("1.2.3-beta.1", "1.2.3")).toBe(0)
    expect(compareVersions("1.2.4+build.7", "1.2.3")).toBe(1)
  })

  it("treats missing or invalid segments as zero", () => {
    expect(compareVersions("1.2", "1.2.0")).toBe(0)
    expect(compareVersions("bad", "0.0.1")).toBe(-1)
  })

  it("checks whether the current version is below a mandatory minimum", () => {
    expect(isBelowMinVersion("0.1.0", "0.2.0")).toBe(true)
    expect(isBelowMinVersion("0.2.0", "0.2.0")).toBe(false)
    expect(isBelowMinVersion("0.2.1", null)).toBe(false)
  })
})
