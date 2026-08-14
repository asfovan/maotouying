import { describe, expect, it } from "vitest"
import {
  formatPathForClipboard,
  getFileExtension,
  joinPath,
  normalizePath,
  normalizePathForComparison,
  relativePath,
  relativePathForComparison,
  resolvePath,
  sanitizeWindowsVerbatimPaths,
  stripWindowsVerbatimPathPrefix,
} from "@/lib/path-utils"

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

describe("getFileExtension", () => {
  it.each([
    ["README", ""],
    [".gitignore", ""],
    ["a.tar.gz", "gz"],
    ["\\\\?\\C:\\x.pdf", "pdf"],
    ["C:/a.b/README", ""],
    ["C:/CASE/PLEADING.PDF", "pdf"],
  ])("returns %s -> %s", (path, expected) => {
    expect(getFileExtension(path)).toBe(expected)
  })
})

describe("path-utils Windows verbatim paths", () => {
  it("strips local and UNC verbatim prefixes", () => {
    expect(stripWindowsVerbatimPathPrefix("\\\\?\\F:\\cases\\demo")).toBe("F:\\cases\\demo")
    expect(stripWindowsVerbatimPathPrefix("\\\\?\\UNC\\server\\share\\demo")).toBe(
      "\\\\server\\share\\demo",
    )
    expect(normalizePath("//?/F:/cases/demo")).toBe("F:/cases/demo")
    expect(normalizePath("//?/UNC/server/share/demo")).toBe("//server/share/demo")
  })

  it("formats copied Windows paths without exposing the verbatim prefix", () => {
    expect(formatPathForClipboard("\\\\?\\F:\\cases\\demo\\a.jpg")).toBe(
      "F:\\cases\\demo\\a.jpg",
    )
    expect(formatPathForClipboard("F:/cases/demo/a.jpg")).toBe("F:\\cases\\demo\\a.jpg")
    expect(formatPathForClipboard("//server/share/demo/a.jpg")).toBe(
      "\\\\server\\share\\demo\\a.jpg",
    )
  })

  it("removes verbatim prefixes embedded in user-facing text", () => {
    expect(sanitizeWindowsVerbatimPaths(
      "目标目录已存在：'\\\\?\\F:\\cases\\demo'；共享目录：'\\\\?\\UNC\\server\\share\\demo'",
    )).toBe("目标目录已存在：'F:\\cases\\demo'；共享目录：'\\\\server\\share\\demo'")
  })
})

describe("path-utils comparison paths", () => {
  it("compares Windows drive and UNC paths case-insensitively", () => {
    expect(normalizePathForComparison("C:\\Cases\\Demo\\A.PDF")).toBe("c:/cases/demo/a.pdf")
    expect(relativePathForComparison(
      "C:/CASES/DEMO",
      "c:/cases/demo/Materials/A.pdf",
    )).toBe("materials/a.pdf")
    expect(relativePathForComparison(
      "\\\\SERVER\\Share\\Cases",
      "//server/share/cases/Demo/a.pdf",
    )).toBe("demo/a.pdf")
  })

  it("keeps POSIX path comparison case-sensitive", () => {
    expect(normalizePathForComparison("/Cases/Demo/A.pdf")).toBe("/Cases/Demo/A.pdf")
    expect(relativePathForComparison("/Cases/Demo", "/cases/demo/a.pdf")).toBeNull()
  })
})
