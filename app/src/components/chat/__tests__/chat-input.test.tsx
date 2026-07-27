import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { ChatInput } from "@/components/chat/chat-input"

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
})
