import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { StreamingMessage } from "@/components/chat/chat-message"
import { ToolStatusBar } from "@/components/chat/parts/tool-status-bar"

describe("ToolStatusBar", () => {
  it("keeps completed tools as a collapsed Chinese summary with arguments and result size", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-1",
          name: "read_file",
          status: "completed",
          argumentsSummary: "materials/合同.md:0-32768",
          resultBytes: 4096,
        }}
      />,
    )

    expect(html).toContain("<details")
    expect(html).not.toContain("<details open")
    expect(html).toContain("文件读取")
    expect(html).toContain("materials/合同.md:0-32768")
    expect(html).toContain("4.0 KB")
  })

  it("does not reveal unknown function names", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-2",
          name: "internal_secret_tool",
          status: "running",
          argumentsSummary: "合同.pdf",
        }}
      />,
    )

    expect(html).toContain("正在执行工具：合同.pdf")
    expect(html).not.toContain("internal_secret_tool")
  })
})

describe("StreamingMessage parallel tool status", () => {
  it("renders each supplied status line", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage
        content=""
        statusLines={[
          "正在读取 合同一.pdf",
          "正在读取 合同二.pdf",
          "正在搜索 证据目录",
          "正在执行合同审查",
          "等 2 项",
        ]}
      />,
    )

    expect(html).toContain("正在读取 合同一.pdf")
    expect(html).toContain("正在读取 合同二.pdf")
    expect(html).toContain("正在搜索 证据目录")
    expect(html).toContain("正在执行合同审查")
    expect(html).toContain("等 2 项")
  })
})
