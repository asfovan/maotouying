import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ChatModelToolbar } from "@/components/chat/chat-model-toolbar"
import { useAppStore } from "@/stores/app-store"

function renderToolbar() {
  return renderToStaticMarkup(
    <ChatModelToolbar config={useAppStore.getState().llmConfig} onChange={() => {}} />,
  )
}

describe("ChatModelToolbar", () => {
  it("shows the context ring to the left of the mention toggle", () => {
    const html = renderToolbar()

    const ringIndex = html.indexOf("上下文剩余")
    const mentionIndex = html.indexOf("多选引用")

    expect(ringIndex).toBeGreaterThanOrEqual(0)
    expect(mentionIndex).toBeGreaterThanOrEqual(0)
    expect(ringIndex).toBeLessThan(mentionIndex)
  })

  it("starts a fresh conversation with a full ring", () => {
    expect(renderToolbar()).toContain("上下文剩余 100%")
  })
})
