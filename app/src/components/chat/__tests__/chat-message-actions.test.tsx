import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { ChatMessage } from "@/components/chat/chat-message"
import type { DisplayMessage } from "@/stores/chat-store"

function renderMessage(message: DisplayMessage) {
  return renderToStaticMarkup(
    <ChatMessage
      message={message}
      isLastAssistant
      onRegenerate={vi.fn()}
    />,
  )
}

describe("ChatMessage completion actions", () => {
  it("hides time and regenerate actions for tool execution messages", () => {
    const html = renderMessage({
      id: "tool-message",
      role: "assistant",
      content: "",
      timestamp: new Date(2026, 6, 26, 18, 30).getTime(),
      conversationId: "conversation-1",
      toolCalls: [{
        id: "tool-1",
        name: "run_contract_review",
        arguments: {},
        startedAt: 1,
      }],
      parts: [{
        type: "tool",
        toolCallId: "tool-1",
        name: "run_contract_review",
        status: "running",
      }],
    })

    expect(html).toContain("正在执行合同审查")
    expect(html).not.toContain('aria-label="重新生成"')
    expect(html).not.toContain('aria-label="法条校验"')
    expect(html).not.toContain("消息时间")
  })

  it("shows time and regenerate actions for the final LLM text output", () => {
    const html = renderMessage({
      id: "final-message",
      role: "assistant",
      content: "合同审查已完成。",
      timestamp: new Date(2026, 6, 26, 18, 30).getTime(),
      conversationId: "conversation-1",
      parts: [{ type: "text", text: "合同审查已完成。" }],
    })

    expect(html).toContain('aria-label="重新生成"')
    expect(html).toContain('aria-label="法条校验"')
    expect(html).toContain("消息时间")
  })
})
