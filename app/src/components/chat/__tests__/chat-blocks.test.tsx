import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FileText } from "lucide-react"
import { ChatProcessLine } from "@/components/chat/blocks/chat-process-line"
import { ChatResultCard } from "@/components/chat/blocks/chat-result-card"
import { ChatFileRef } from "@/components/chat/blocks/chat-file-ref"
import { FileOutputCard } from "@/components/chat/file-output-card"

describe("ChatProcessLine", () => {
  it("stays frameless so result cards read as the heavier thing", () => {
    const html = renderToStaticMarkup(
      <ChatProcessLine status="completed" title="文件读取已完成" meta={["合同.pdf", "32 KB"]} />,
    )

    expect(html).toContain("文件读取已完成")
    expect(html).toContain("合同.pdf · 32 KB")
    expect(html).not.toContain("shadow-sm")
    expect(html).not.toContain("rounded-lg border")
  })

  it("offers no disclosure when there is nothing to disclose", () => {
    const html = renderToStaticMarkup(<ChatProcessLine status="completed" title="联网搜索已完成" />)

    expect(html).not.toContain("collapsible-trigger")
  })

  it("discloses real content rather than filler when given children", () => {
    const collapsed = renderToStaticMarkup(
      <ChatProcessLine status="completed" title="文件读取已完成">
        <p>materials/很长的合同路径.md:0-32768</p>
      </ChatProcessLine>,
    )
    const expanded = renderToStaticMarkup(
      <ChatProcessLine status="completed" title="文件读取已完成" defaultOpen>
        <p>materials/很长的合同路径.md:0-32768</p>
      </ChatProcessLine>,
    )

    expect(collapsed).toContain("collapsible-trigger")
    // The panel only mounts once opened, so the body cost is not paid up front.
    expect(collapsed).not.toContain("materials/很长的合同路径.md:0-32768")
    expect(expanded).toContain("materials/很长的合同路径.md:0-32768")
  })

  it("keeps the chevron beside the meta rather than pushed to the far right", () => {
    const html = renderToStaticMarkup(
      <ChatProcessLine status="neutral" title="推理过程" meta={["1,240 字"]}>
        <p>思考正文</p>
      </ChatProcessLine>,
    )

    expect(html).not.toContain("ml-auto")
    expect(html).not.toContain("hover:bg-")
    expect(html).toContain("w-fit")
  })

  it("announces failures assertively", () => {
    const html = renderToStaticMarkup(<ChatProcessLine status="error" title="合同审查失败" />)

    expect(html).toContain('role="alert"')
    expect(html).toContain('aria-live="assertive"')
  })

  it("drops empty meta entries instead of printing stray separators", () => {
    const html = renderToStaticMarkup(
      <ChatProcessLine status="completed" title="记忆维护已完成" meta={[null, "  ", "1.2 KB"]} />,
    )

    expect(html).toContain("1.2 KB")
    expect(html).not.toContain("· ·")
  })
})

describe("ChatResultCard", () => {
  it("renders actions after the body so every card puts them bottom-right", () => {
    const html = renderToStaticMarkup(
      <ChatResultCard
        icon={FileText}
        title="已生成草稿"
        actions={<button type="button">打开</button>}
      >
        <p>正文内容</p>
      </ChatResultCard>,
    )

    expect(html.indexOf("正文内容")).toBeLessThan(html.indexOf("打开"))
    expect(html).toContain("justify-end")
  })

  it("keeps one shell across states, swapping only the tone", () => {
    const normal = renderToStaticMarkup(
      <ChatResultCard icon={FileText} title="已生成草稿" />,
    )
    const failed = renderToStaticMarkup(
      <ChatResultCard icon={FileText} title="生成失败" tone="error" />,
    )

    for (const html of [normal, failed]) {
      expect(html).toContain("rounded-lg border")
      expect(html).not.toContain("shadow-sm")
      expect(html).toContain("p-3")
    }
    expect(failed).toContain("border-destructive/30")
    expect(normal).toContain("bg-muted/45")
  })

  it("uses tokens rather than hardcoded light-mode colours", () => {
    const html = renderToStaticMarkup(<ChatResultCard icon={FileText} title="已生成草稿" />)

    expect(html).not.toMatch(/#[0-9A-Fa-f]{6}/)
  })
})

describe("ChatFileRef", () => {
  it("names a file with its type icon and shortens the path by default", () => {
    const html = renderToStaticMarkup(<ChatFileRef path="materials/证据/合同一.pdf" />)

    expect(html).toContain("合同一.pdf")
    expect(html).not.toContain(">materials/证据/合同一.pdf<")
    expect(html).toContain("text-red-600")
  })

  it("shows the whole path when asked", () => {
    const html = renderToStaticMarkup(<ChatFileRef path="answer/起诉状.md" showFullPath />)

    expect(html).toContain("answer/起诉状.md")
  })

  it("can suppress the path tooltip when a separate open action is present", () => {
    const html = renderToStaticMarkup(
      <ChatFileRef path="answer/起诉状.md" showFullPath showTooltip={false} />,
    )

    expect(html).not.toContain('title="answer/起诉状.md"')
  })
})

describe("FileOutputCard", () => {
  it("uses an icon-only new-window action instead of a bottom-right open button", () => {
    const html = renderToStaticMarkup(
      <FileOutputCard
        part={{
          type: "file",
          path: "answer/起诉状.md",
          bytesWritten: 1024,
          mode: "create_draft",
          summary: "草稿已保存",
        }}
      />,
    )

    expect(html).toContain("已生成草稿")
    expect(html).toContain('aria-label="新窗口打开"')
    expect(html).toContain("inline-flex max-w-full items-center")
    expect(html).not.toContain("min-w-0 flex-1")
    expect(html).not.toContain('title="answer/起诉状.md"')
    expect(html).not.toContain(">打开</button>")
    expect(html).not.toContain("justify-end")
  })
})
