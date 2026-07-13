import { describe, expect, it } from "vitest"
import { joinPath, relativePath, resolvePath } from "@/lib/path-utils"

describe("path-utils UNC support", () => {
  it("preserves UNC roots while resolving segments", () => {
    expect(resolvePath("\\\\server\\share\\cases\\..\\demo")).toBe("//server/share/demo")
    expect(resolvePath("//server/share/../../demo")).toBe("//server/share/demo")
  })

  it("preserves UNC roots when joining paths", () => {
    expect(joinPath("//server/share", "cases", "demo")).toBe("//server/share/cases/demo")
  })

  it("computes relative paths within an UNC share", () => {
    expect(relativePath("//server/share/cases", "//server/share/cases/demo/a.md")).toBe("demo/a.md")
  })
})
