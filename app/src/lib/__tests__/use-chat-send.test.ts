import { describe, expect, it } from "vitest"

import {
  formatToolPreparingStatusLabel,
  formatToolStatusLabel,
  MANUAL_STOP_NOTICE,
  MANUAL_STOP_TOOL_ERROR,
} from "@/lib/use-chat-send"

describe("use-chat-send helpers", () => {
  it("formats read_file status with the target filename", () => {
    expect(
      formatToolStatusLabel(
        "read_file",
        JSON.stringify({ path: "/cases/demo/materials/contracts/合同.pdf" }),
      ),
    ).toBe("正在读取 合同.pdf")
  })

  it("formats list_directory and search_in_directory with directory names", () => {
    expect(
      formatToolStatusLabel(
        "list_directory",
        JSON.stringify({ path: "/cases/demo/materials/contracts/" }),
      ),
    ).toBe("正在列出 contracts")

    expect(
      formatToolStatusLabel(
        "search_in_directory",
        JSON.stringify({ path: "/cases/demo/materials/evidence" }),
      ),
    ).toBe("正在搜索 evidence")
  })

  it("falls back to generic labels when arguments cannot be parsed", () => {
    expect(formatToolStatusLabel("read_file", "{")).toBe("正在读取文件")
    expect(formatToolStatusLabel("list_directory", JSON.stringify({ query: "付款" }))).toBe(
      "正在列出目录",
    )
    expect(formatToolStatusLabel("unknown_tool", "{}")).toBe("正在 unknown_tool")
  })

  it("formats early tool preparation labels", () => {
    expect(
      formatToolPreparingStatusLabel(
        "read_file",
        JSON.stringify({ path: "/cases/demo/materials/合同.pdf" }),
      ),
    ).toBe("正在准备读取 合同.pdf")

    expect(formatToolPreparingStatusLabel("search_in_directory", "{}")).toBe("正在准备搜索")
  })

  it("uses explicit stop texts for manual cancellation", () => {
    expect(MANUAL_STOP_TOOL_ERROR).toBe("aborted")
    expect(MANUAL_STOP_NOTICE).toBe("已停止生成。当前请求未继续执行。")
  })
})
