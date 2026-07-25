import { beforeEach, describe, expect, it } from "vitest"

import { chatMessagesToLLM, useChatStore } from "@/stores/chat-store"
import {
  getToolResultByteLength,
  TOOL_RESULT_LLM_HISTORY_MAX_BYTES,
  TOOL_RESULT_LLM_HISTORY_TOTAL_MAX_BYTES,
} from "@/lib/tool-result-budget"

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

  it("continues numeric message ids after loading history", () => {
    const conversationId = useChatStore.getState().createConversation()
    useChatStore.getState().setMessages([
      {
        id: "9000",
        role: "user",
        content: "历史消息",
        timestamp: Date.now(),
        conversationId,
      },
    ])

    const nextMessageId = useChatStore.getState().addMessage("user", "新消息")

    expect(Number(nextMessageId)).toBeGreaterThan(9000)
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
          parts: [
            {
              type: "tool",
              toolCallId: "pending",
              name: "read_file",
              status: "running",
            },
            {
              type: "tool",
              toolCallId: "done",
              name: "list_directory",
              status: "completed",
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
      parts: [
        {
          type: "tool",
          toolCallId: "pending",
          name: "read_file",
          status: "error",
        },
        {
          type: "tool",
          toolCallId: "done",
          name: "list_directory",
          status: "completed",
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

  it("tracks the active streaming session start time", () => {
    const conversationId = useChatStore.getState().createConversation()

    useChatStore.getState().setStreaming(true, conversationId)

    expect(useChatStore.getState().streamingStartedAt).toEqual(expect.any(Number))

    useChatStore.getState().setStreaming(false)

    expect(useChatStore.getState().streamingStartedAt).toBeNull()
  })

  it("carries the locked model snapshot from streaming into the finalized message", () => {
    const conversationId = useChatStore.getState().createConversation()
    const modelMeta = {
      providerId: "openai" as const,
      modelId: "gpt-5.6-terra",
    }

    useChatStore.getState().setStreaming(true, conversationId, modelMeta)

    expect(useChatStore.getState().streamingModelMeta).toEqual(modelMeta)

    useChatStore.getState().finalizeStream("这是流式回复。")

    expect(useChatStore.getState().messages).toEqual([
      expect.objectContaining({
        role: "assistant",
        content: "这是流式回复。",
        modelMeta,
      }),
    ])
    expect(useChatStore.getState().streamingModelMeta).toBeNull()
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

  it("passes assistant thinking blocks through to LLM history", () => {
    const messages = chatMessagesToLLM([
      {
        id: "m1",
        role: "assistant",
        content: "我先读取文件。",
        timestamp: Date.now(),
        conversationId: "conv",
        thinkingBlocks: [
          {
            type: "thinking",
            thinking: "Need read the contract before analysis.",
            signature: "sig_123",
          },
        ],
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

    expect(messages[0]).toMatchObject({
      role: "assistant",
      content: "我先读取文件。",
      thinkingBlocks: [
        {
          type: "thinking",
          thinking: "Need read the contract before analysis.",
          signature: "sig_123",
        },
      ],
      tool_calls: [
        {
          id: "tool-1",
          function: {
            name: "read_file",
            arguments: "{\"path\":\"notes/a.md\"}",
          },
        },
      ],
    })
  })

  it("stores message parts while keeping LLM history based on content and tool calls", () => {
    const messages = chatMessagesToLLM([
      {
        id: "m1",
        role: "assistant",
        content: "已生成草稿。",
        timestamp: Date.now(),
        conversationId: "conv",
        parts: [
          { type: "text", text: "UI 文本" },
          {
            type: "file",
            path: "/cases/demo/drafts/a.md",
            bytesWritten: 12,
            mode: "create_draft",
            summary: "草稿",
          },
        ],
      },
    ])

    expect(messages).toEqual([
      {
        role: "assistant",
        content: "已生成草稿。",
        tool_calls: undefined,
        thinkingBlocks: undefined,
      },
    ])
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
            refId: "ref-abc12345",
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

  it("adds read_by_ref hints when old large tool results are omitted", () => {
    const largeResult = "案情".repeat(TOOL_RESULT_LLM_HISTORY_MAX_BYTES)
    const messages = chatMessagesToLLM([
      {
        id: "m1",
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        conversationId: "conv",
        toolCalls: Array.from({ length: 5 }, (_, index) => ({
          id: `tool-${index}`,
          name: "read_file",
          arguments: { path: `materials/${index}.md` },
          refId: `ref-abc1234${index}`,
          result: largeResult,
          startedAt: Date.now(),
          endedAt: Date.now(),
        })),
      },
    ])

    const omitted = messages.find(
      (message) => message.role === "tool" && message.content.includes("omitted_tool_result"),
    )
    expect(omitted?.content).toContain("ref=")
    expect(omitted?.content).toContain("read_by_ref")
  })

  it("does not emit incomplete tool calls without matching tool results", () => {
    const messages = chatMessagesToLLM([
      {
        id: "m1",
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        conversationId: "conv",
        toolCalls: [
          {
            id: "pending",
            name: "read_file",
            arguments: { path: "materials/pending.md" },
            startedAt: Date.now(),
          },
          {
            id: "done",
            name: "read_file",
            arguments: { path: "materials/done.md" },
            result: "done result",
            startedAt: Date.now(),
            endedAt: Date.now(),
          },
        ],
      },
    ])

    const assistantMessage = messages.find((message) => message.role === "assistant")
    const toolMessages = messages.filter((message) => message.role === "tool")

    expect(assistantMessage?.tool_calls?.map((toolCall) => toolCall.id)).toEqual(["done"])
    expect(toolMessages.map((message) => message.tool_call_id)).toEqual(["done"])
  })

  it("keeps total historical tool result content within the LLM history budget", () => {
    const largeResult = "案情".repeat(TOOL_RESULT_LLM_HISTORY_MAX_BYTES)
    const sourceMessages = Array.from({ length: 4 }, (_, index) => ({
      id: `m${index + 1}`,
      role: "assistant" as const,
      content: "",
      timestamp: Date.now() + index,
      conversationId: "conv",
      toolCalls: [
        {
          id: `tool-${index + 1}`,
          name: "read_file",
          arguments: { path: `materials/${index + 1}.md` },
          result: `${largeResult}-${index + 1}`,
          startedAt: Date.now(),
          endedAt: Date.now(),
        },
      ],
    }))

    const messages = chatMessagesToLLM(sourceMessages)
    const toolMessages = messages.filter((message) => message.role === "tool")
    const totalBudgetedToolResultBytes = toolMessages
      .filter((message) => !message.content.startsWith("<omitted_tool_result"))
      .reduce(
      (total, message) => total + getToolResultByteLength(message.content),
      0,
    )

    expect(totalBudgetedToolResultBytes).toBeLessThanOrEqual(TOOL_RESULT_LLM_HISTORY_TOTAL_MAX_BYTES)

    const oldestToolMessage = toolMessages.find((message) => message.tool_call_id === "tool-1")
    const newestToolMessage = toolMessages.find((message) => message.tool_call_id === "tool-4")
    const newestSummary = JSON.parse(newestToolMessage?.content ?? "{}") as {
      truncated?: boolean
      preview?: string
    }

    expect(oldestToolMessage?.content).toContain("<omitted_tool_result")
    expect(oldestToolMessage?.content).toContain("args_summary=\"materials/1.md:0-default\"")
    expect(newestSummary.truncated).toBe(true)
    expect(newestSummary.preview).toBeTruthy()

    const toolResultIds = new Set(toolMessages.map((message) => message.tool_call_id))
    for (const message of messages) {
      for (const toolCall of message.tool_calls ?? []) {
        expect(toolResultIds.has(toolCall.id)).toBe(true)
      }
    }
  })
})
