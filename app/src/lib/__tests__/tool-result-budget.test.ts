import { describe, expect, it } from "vitest"
import { summarizeToolArguments } from "@/lib/tool-result-budget"

describe("summarizeToolArguments", () => {
  it("prioritizes a PDF page window over its byte slice", () => {
    expect(summarizeToolArguments("read_file", {
      path: "F:/cases/demo/materials/案卷.pdf",
      start_page: 13,
      end_page: 44,
      offset: 0,
      limit: 65536,
    })).toBe("案卷.pdf · 第 13-44 页 · 文本上限 64.0 KB")
  })

  it("keeps byte ranges for ordinary text reads", () => {
    expect(summarizeToolArguments("read_file", {
      path: "/cases/demo/materials/合同.md",
      offset: 128,
      limit: 1024,
    })).toBe("合同.md · 字节 128-1152")
  })
})
