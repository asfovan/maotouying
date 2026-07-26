import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import {
  shouldShowAssistantFloatAction,
  WorkspaceTabs,
} from "@/components/layout/workspace-tabs"

function renderWorkspaceTabs() {
  return renderToStaticMarkup(
    <WorkspaceTabs
      leftCollapsed={false}
      leftToggleDisabled={false}
      onToggleLeft={vi.fn()}
      rightCollapsed={false}
      rightToggleDisabled={false}
      onToggleRight={vi.fn()}
      onSwitchCase={vi.fn()}
    >
      <div>工作区内容</div>
    </WorkspaceTabs>,
  )
}

describe("WorkspaceTabs switch-case entry", () => {
  it("replaces the disabled add-case icon beside the parent tab", () => {
    const html = renderWorkspaceTabs()

    expect(html).toContain('aria-label="切换案件"')
    expect(html).toContain("lucide-arrow-left-right")
    expect(html).not.toContain("添加案件（尚未开放）")
    expect(html).not.toContain("多案件工作区尚未开放")
  })

  it("shows the floating-window action only for the active docked assistant tab", () => {
    const assistantTab = {
      id: "view:assistant",
      type: "view" as const,
      view: "assistant" as const,
      title: "AI 助手",
      closable: false,
    }
    const searchTab = {
      id: "view:search",
      type: "view" as const,
      view: "search" as const,
      title: "全文搜索",
      closable: true,
    }

    expect(shouldShowAssistantFloatAction(assistantTab, false)).toBe(true)
    expect(shouldShowAssistantFloatAction(searchTab, false)).toBe(false)
    expect(shouldShowAssistantFloatAction(assistantTab, true)).toBe(false)

    const html = renderWorkspaceTabs()
    expect(html).toContain('aria-label="浮动窗口打开"')
    expect(html.indexOf('aria-label="浮动窗口打开"'))
      .toBeLessThan(html.indexOf('aria-label="管理工作区标签"'))
  })
})
