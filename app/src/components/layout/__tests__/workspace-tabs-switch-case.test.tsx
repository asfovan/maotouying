import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import {
  getDisplayedWorkspacePanes,
  WORKSPACE_SPLIT_LABEL,
  WorkspaceTabs,
  workspaceTabShowsTooltip,
} from "@/components/layout/workspace-tabs"
import { ASSISTANT_TAB_ID, createWorkspaceViewTab } from "@/lib/workspace-session"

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
      {() => <div>工作区内容</div>}
    </WorkspaceTabs>,
  )
}

describe("WorkspaceTabs switch-case entry", () => {
  it("replaces the disabled add-case icon beside the parent tab", () => {
    const html = renderWorkspaceTabs()

    expect(html).toContain('aria-label="切换案件"')
    expect(html).toContain("lucide-arrow-left-right")
    expect(html).toContain('aria-label="新建会话"')
    expect(html).toContain("lucide-message-square-plus")
    expect(html).toContain('aria-label="历史会话"')
    expect(html).toContain("lucide-clock")
    expect(html).not.toContain("添加案件（尚未开放）")
    expect(html).not.toContain("多案件工作区尚未开放")

    expect(html.indexOf('aria-label="切换案件"'))
      .toBeLessThan(html.indexOf('aria-label="新建会话"'))
    expect(html.indexOf('aria-label="新建会话"'))
      .toBeLessThan(html.indexOf('aria-label="历史会话"'))
    expect(html.indexOf('aria-label="历史会话"'))
      .toBeLessThan(html.indexOf('aria-label="折叠案件文件"'))
  })

  it("does not expose an assistant floating-window action", () => {
    const html = renderWorkspaceTabs()

    expect(html).not.toContain("浮动窗口")
    expect(html).toContain('aria-label="管理工作区标签"')
  })

  it("shows a close icon whose accessible action creates a new assistant conversation", () => {
    const html = renderWorkspaceTabs()

    expect(html).toContain('aria-label="关闭当前 AI 会话并新建会话"')
    expect(html).toContain("lucide-x")
  })

  it("uses the same neutral color and hover geometry for the three parent-tab actions", () => {
    const html = renderWorkspaceTabs()

    for (const label of ["切换案件", "新建会话", "历史会话"]) {
      const button = html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0]
      expect(button).toContain("h-7")
      expect(button).toContain("w-9")
      expect(button).toContain("rounded-full")
      expect(button).toContain("text-[#7E7F7E]")
      expect(button).toContain("hover:bg-[#DEDCD3]")
    }
  })

  it("groups assistant conversation actions on the right before the file-tree toggle", () => {
    const html = renderWorkspaceTabs()

    const group = html.match(
      /<div role="group" aria-label="AI 会话操作" class="([^"]+)"/,
    )
    expect(group?.[1]).toContain("ml-auto")
    expect(group?.[1]).toContain("rounded-full")
    expect(group?.[1]).toContain("bg-workspace/70")
    expect(html).toContain('class="mx-0.5 h-4 w-px shrink-0 bg-[#D8D5CC]"')
    expect(html).toMatch(
      /aria-label="AI 会话操作"[\s\S]*aria-label="新建会话"[\s\S]*aria-label="历史会话"[\s\S]*aria-label="折叠案件文件"/,
    )
    expect(html).toMatch(
      /<span class="ml-2 mr-2 inline-flex shrink-0"[^>]*><button[^>]*aria-label="折叠案件文件"/,
    )
  })

  it("does not show a tooltip for the fixed assistant tab", () => {
    expect(workspaceTabShowsTooltip(ASSISTANT_TAB_ID)).toBe(false)
    expect(workspaceTabShowsTooltip("file:C:/cases/contract.docx")).toBe(true)
    expect(workspaceTabShowsTooltip("view:search")).toBe(true)
  })

  it("keeps the split icon visible but disabled for the singleton assistant", () => {
    const html = renderWorkspaceTabs()

    expect(html).toContain("lucide-columns-2")
    expect(html).toContain('aria-label="AI 助手不支持分屏"')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="AI 助手不支持分屏"/)
  })

  it("labels the action as a left split and renders the new pane on the left", () => {
    const assistantTab = createWorkspaceViewTab("assistant")
    const searchTab = createWorkspaceViewTab("search")
    const primaryPane = {
      id: "primary" as const,
      tabs: [assistantTab],
      activeTabId: assistantTab.id,
    }
    const secondaryPane = {
      id: "secondary" as const,
      tabs: [searchTab],
      activeTabId: searchTab.id,
    }

    expect(WORKSPACE_SPLIT_LABEL).toBe("向左分屏")
    expect(getDisplayedWorkspacePanes([primaryPane, secondaryPane]).map((pane) => pane.id))
      .toEqual(["secondary", "primary"])
  })
})
