import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { StreamingMessage } from "@/components/chat/chat-message"
import { formatToolDuration, ToolStatusBar } from "@/components/chat/parts/tool-status-bar"

describe("ToolStatusBar", () => {
  it("states completion in the summary line with arguments, size and duration", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-1",
          name: "read_file",
          status: "completed",
          argumentsSummary: "materials/合同.md:0-32768",
          resultBytes: 4096,
          durationMs: 12_400,
        }}
      />,
    )

    expect(html).toContain("文件读取已完成")
    expect(html).toContain("materials/合同.md:0-32768")
    expect(html).toContain("4.0 KB")
    expect(html).toContain("12 秒")
    expect(html).not.toContain("展开项保留本次调用摘要")
  })

  it("keeps one decimal on short durations and drops it on long ones", () => {
    expect(formatToolDuration(3_400)).toBe("3.4 秒")
    expect(formatToolDuration(12_400)).toBe("12 秒")
    expect(formatToolDuration(450)).toBe("450 毫秒")
    expect(formatToolDuration(95_000)).toBe("1 分 35 秒")
    expect(formatToolDuration(undefined)).toBeNull()
  })

  it("offers no disclosure when the summary line already says everything", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-3",
          name: "web_search",
          status: "completed",
          argumentsSummary: "短查询",
        }}
      />,
    )

    expect(html).toContain("联网搜索已完成")
    expect(html).not.toContain("aria-expanded")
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

    expect(html).toContain("正在执行工具")
    expect(html).toContain("合同.pdf")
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

  it("sweeps the status text instead of spinning an icon, and keeps timing in Chinese", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage content="" statusLines={["正在加载记忆文件"]} workingStatusText="已用时 12 秒" />,
    )

    expect(html).toContain("status-shimmer")
    expect(html).toContain("已用时 12 秒")
    expect(html).not.toContain("working...")
    expect(html).not.toContain("animate-spin")
  })

  it("gives every parallel status its own icon instead of crowding one", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage
        content=""
        statusLines={["正在加载记忆文件", "正在准备生成文本产出物"]}
        workingStatusText="已用时 1 分 12 秒"
      />,
    )

    expect(html.match(/data-slot="marker-icon"/g)).toHaveLength(2)
    // The elapsed time belongs to the turn, so it stays on the first row only.
    expect(html.match(/已用时 1 分 12 秒/g)).toHaveLength(1)
  })

  it("drops the model header while continuing a turn that already rendered one", () => {
    const modelMeta = { providerId: "openai" as const, modelId: "gpt-5.6-luna", label: "gpt-5.6-luna" }
    const fresh = renderToStaticMarkup(
      <StreamingMessage content="" statusLines={["正在归并"]} modelMeta={modelMeta} />,
    )
    const continued = renderToStaticMarkup(
      <StreamingMessage content="" statusLines={["正在归并"]} modelMeta={modelMeta} isTurnContinuation />,
    )

    expect(fresh).toContain("gpt-5.6-luna")
    expect(continued).not.toContain("gpt-5.6-luna")
    expect(continued).toContain("正在归并")
  })

  it("alternates the indicator shape so concurrent rows are told apart", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage
        content=""
        statusLines={["正在加载记忆文件", "正在准备生成文本产出物", "正在搜索证据目录"]}
        workingStatusText="已用时 12 秒"
      />,
    )

    expect(html.match(/status-circle/g)).toHaveLength(2)
    expect(html.match(/status-blocks/g)).toHaveLength(1)
  })
})
