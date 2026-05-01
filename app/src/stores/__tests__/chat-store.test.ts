import { beforeEach, describe, expect, it } from "vitest"

import { chatMessagesToLLM, useChatStore } from "@/stores/chat-store"
import { TOOL_RESULT_LLM_HISTORY_MAX_BYTES } from "@/lib/tool-result-budget"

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

  it("keeps small tool results unchanged in LLM history", () => {
    const messages = chatMessagesToLLM([
      {
        id: "m1",
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        conversationId: "conv",
        toolCalls: [
          {
            id: "tool-1",
            name: "read_file",
            arguments: { path: "notes/a.md" },
            result: "small result",
            startedAt: Date.now(),
            endedAt: Date.now(),
          },
        ],
      },
    ])

    expect(messages[messages.length - 1]).toMatchObject({
      role: "tool",
      tool_call_id: "tool-1",
      content: "small result",
    })
  })

  it("compacts large tool results before adding them to LLM history", () => {
    const largeResult = "案情".repeat(TOOL_RESULT_LLM_HISTORY_MAX_BYTES)
    const messages = chatMessagesToLLM([
      {
        id: "m1",
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        conversationId: "conv",
        toolCalls: [
          {
            id: "tool-1",
            name: "read_file",
            arguments: { path: "materials/large.md" },
            result: largeResult,
            startedAt: Date.now(),
            endedAt: Date.now(),
          },
        ],
      },
    ])

    const toolMessage = messages[messages.length - 1]
    expect(toolMessage?.role).toBe("tool")
    expect(toolMessage?.content.length).toBeLessThan(largeResult.length)

    const summary = JSON.parse(toolMessage?.content ?? "{}") as {
      truncated?: boolean
      tool?: string
      originalBytes?: number
      preview?: string
    }
    expect(summary).toMatchObject({
      truncated: true,
      tool: "read_file",
      originalBytes: expect.any(Number),
    })
    expect(summary.preview).toBeTruthy()
  })
})
