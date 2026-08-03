import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { ChatInput, getPkulawSlashCommandQuery } from "@/components/chat/chat-input"
import { PkulawCommandMenu } from "@/components/chat/pkulaw-command-menu"
import { PKULAW_CHAT_COMMANDS } from "@/lib/pkulaw-chat-commands"

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: Object.assign((selector: (state: {
    status: "authenticated"
    user: { id: number }
    managedKeySyncStatus: "available"
  }) => unknown) => selector({
    status: "authenticated",
    user: { id: 1 },
    managedKeySyncStatus: "available",
  }), {
    getState: () => ({
      status: "authenticated",
      user: { id: 1 },
      managedKeySyncStatus: "available",
    }),
  }),
  useBalanceState: () => ({
    balance: 10,
    freshness: "fresh",
    refreshing: false,
    error: null,
    verifiedAt: Date.now(),
  }),
}))

describe("ChatInput", () => {
  it("only opens slash suggestions before the first whitespace", () => {
    expect(getPkulawSlashCommandQuery("/")).toBe("")
    expect(getPkulawSlashCommandQuery("/fab")).toBe("fab")
    expect(getPkulawSlashCommandQuery("/fabao ")).toBeNull()
    expect(getPkulawSlashCommandQuery("请 /fabao")).toBeNull()
  })

  it("renders all MCP command suggestions for a bare slash", () => {
    const html = renderToStaticMarkup(
      <PkulawCommandMenu
        commands={PKULAW_CHAT_COMMANDS}
        highlightedIndex={-1}
        onSelect={() => undefined}
      />,
    )

    expect(html).toContain("北大法宝")
    expect(html).toContain("/fabao")
    expect(html).toContain("自然语言调用法规、法条、案例检索与溯源")
    expect(html).not.toContain("/anhao")
    expect(html).toContain("bg-white")
    expect(html).toContain("size-[13px]")
    expect(html).toContain("hover:bg-[#F3F4F3]")
    expect(html).toContain("m-0.5")
    expect(html).toContain("py-1.5!")
    expect(html).toContain("bg-[#F3F4F3]")
    expect(html).toContain("text-[13px]")
    expect(html).toContain("text-[#969A96]")
    expect(html).toContain("rounded-full")
    expect(html).not.toContain("text-sm")
    expect(html).toContain("text-xs")
  })

  it("keeps the empty locked textarea placeholder visible while streaming", () => {
    const html = renderToStaticMarkup(
      <ChatInput
        isStreaming
        onSend={() => undefined}
        onStop={() => undefined}
      />,
    )
    const textarea = html.match(/<textarea[^>]*>/)?.[0]

    expect(textarea).toContain('placeholder="请输入案件问题"')
    expect(textarea).toContain('readOnly=""')
    expect(textarea).toContain('aria-disabled="true"')
    expect(textarea).not.toMatch(/\sdisabled(?:=|>)/)
    expect(html).toContain('data-slot="chat-input-placeholder"')
    expect(html).toContain(">请输入案件问题</span>")
  })

  it("renders the taller welcome presentation without changing input behavior", () => {
    const html = renderToStaticMarkup(
      <ChatInput
        presentation="welcome"
        placeholder="描述案件问题，或从文件树引用材料"
        isStreaming={false}
        onSend={() => undefined}
        onStop={() => undefined}
      />,
    )

    expect(html).toContain('data-presentation="welcome"')
    expect(html).toContain("min-h-[156px]")
    expect(html).toContain('rows="3"')
    expect(html).toContain("描述案件问题，或从文件树引用材料")
  })

  it("renders a clickable membership lock instead of an editable textarea", () => {
    const html = renderToStaticMarkup(
      <ChatInput
        isStreaming={false}
        onSend={() => undefined}
        onStop={() => undefined}
        onAccessAction={() => undefined}
        accessDecision={{
          allowed: false,
          reason: "membership-required",
          message: "当前账号尚未开通猫头鹰会员。",
          hint: "开通猫头鹰会员后即可使用 AI 能力。",
          action: "membership",
        }}
      />,
    )

    expect(html).toContain("开通猫头鹰会员后即可使用 AI 能力")
    expect(html).not.toContain("<textarea")
    expect(html).toContain("lucide-lock")
  })
})
