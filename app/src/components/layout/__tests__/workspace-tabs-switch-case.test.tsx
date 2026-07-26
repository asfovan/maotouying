import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { WorkspaceTabs } from "@/components/layout/workspace-tabs"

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

  it("does not expose an assistant floating-window action", () => {
    const html = renderWorkspaceTabs()

    expect(html).not.toContain("浮动窗口")
    expect(html).toContain('aria-label="管理工作区标签"')
  })
})
