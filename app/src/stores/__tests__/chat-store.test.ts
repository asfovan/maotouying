import { beforeEach, describe, expect, it } from "vitest"

import { useChatStore } from "@/stores/chat-store"

describe("chat-store", () => {
  beforeEach(() => {
    useChatStore.getState().reset()
  })

  it("adds a message to a specific conversation without depending on the active conversation", () => {
    const firstConversationId = useChatStore.getState().createConversation()
    const secondConversationId = useChatStore.getState().createConversation()

    useChatStore.getState().setActiveConversation(firstConversationId)

    const messageId = useChatStore
      .getState()
      .addMessageToConversation(secondConversationId, "assistant", "文件过多，请缩小范围。")

    expect(messageId).toBeTruthy()
    expect(useChatStore.getState().messages).toEqual([
      expect.objectContaining({
        id: messageId,
        conversationId: secondConversationId,
        role: "assistant",
        content: "文件过多，请缩小范围。",
      }),
    ])
  })

  it("marks only pending tool calls in the target conversation as aborted", () => {
    const targetConversationId = useChatStore.getState().createConversation()
    const otherConversationId = useChatStore.getState().createConversation()

    useChatStore.setState({
      messages: [
        {
          id: "m1",
          role: "assistant",
          content: "",
          timestamp: Date.now(),
          conversationId: targetConversationId,
          toolCalls: [
            {
              id: "pending",
              name: "read_file",
              arguments: {},
              startedAt: Date.now(),
            },
            {
              id: "done",
              name: "list_directory",
              arguments: {},
              startedAt: Date.now(),
              endedAt: Date.now(),
              result: "[]",
            },
          ],
        },
        {
          id: "m2",
          role: "assistant",
          content: "",
          timestamp: Date.now(),
          conversationId: otherConversationId,
          toolCalls: [
            {
              id: "other",
              name: "read_file",
              arguments: {},
              startedAt: Date.now(),
            },
          ],
        },
      ],
    })

    useChatStore.getState().failPendingToolCallsInConversation(targetConversationId, "aborted")

    const [targetMessage, otherMessage] = useChatStore.getState().messages

    expect(targetMessage).toMatchObject({
      id: "m1",
      toolCalls: [
        {
          id: "pending",
          name: "read_file",
          arguments: {},
          startedAt: expect.any(Number),
          error: "aborted",
          endedAt: expect.any(Number),
        },
        {
          id: "done",
          name: "list_directory",
          arguments: {},
          startedAt: expect.any(Number),
          endedAt: expect.any(Number),
          result: "[]",
        },
      ],
    })

    expect(otherMessage).toMatchObject({
      id: "m2",
      toolCalls: [
        {
          id: "other",
          name: "read_file",
          arguments: {},
          startedAt: expect.any(Number),
        },
      ],
    })
    expect(otherMessage?.toolCalls?.[0]?.error).toBeUndefined()
    expect(otherMessage?.toolCalls?.[0]?.endedAt).toBeUndefined()
  })

  it("tracks and clears OCR caching status", () => {
    useChatStore.getState().setOcrCachingFile("合同.pdf")
    expect(useChatStore.getState().ocrCachingFile).toBe("合同.pdf")

    useChatStore.getState().setStreaming(false)
    expect(useChatStore.getState().ocrCachingFile).toBeNull()
  })
})
