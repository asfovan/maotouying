import { describe, expect, it } from "vitest"
import {
  ASSISTANT_HISTORY_POPOVER_ALIGN,
  ASSISTANT_HISTORY_POPOVER_CLASS,
  sortAssistantConversations,
} from "@/components/chat/assistant-conversation-actions"
import { decideNewAssistantConversation } from "@/hooks/use-assistant-conversation-starter"

describe("assistant conversation actions", () => {
  it("rejects new conversations until history is ready", () => {
    expect(decideNewAssistantConversation({
      historyReady: false,
      isStreaming: false,
    })).toMatchObject({
      action: "reject",
      message: expect.stringContaining("尚未加载完成"),
    })
  })

  it("rejects new conversations while streaming", () => {
    expect(decideNewAssistantConversation({
      historyReady: true,
      isStreaming: true,
    })).toMatchObject({
      action: "reject",
      message: expect.stringContaining("回复完成"),
    })
  })

  it("allows new conversations when history is ready and idle", () => {
    expect(decideNewAssistantConversation({
      historyReady: true,
      isStreaming: false,
    })).toEqual({ action: "execute" })
  })

  it("sorts history by most recently updated without mutating the store list", () => {
    const conversations = [
      { id: "older", title: "较早", createdAt: 1, updatedAt: 2 },
      { id: "latest", title: "最近", createdAt: 3, updatedAt: 4 },
    ]

    expect(sortAssistantConversations(conversations).map((item) => item.id))
      .toEqual(["latest", "older"])
    expect(conversations.map((item) => item.id)).toEqual(["older", "latest"])
  })

  it("keeps the history popover at a fixed width and height", () => {
    expect(ASSISTANT_HISTORY_POPOVER_CLASS).toContain("w-72")
    expect(ASSISTANT_HISTORY_POPOVER_CLASS).toContain("h-80")
    expect(ASSISTANT_HISTORY_POPOVER_CLASS).toContain("overflow-hidden")
    expect(ASSISTANT_HISTORY_POPOVER_ALIGN).toBe("end")
  })
})
