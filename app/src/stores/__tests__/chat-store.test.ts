import { beforeEach, describe, expect, it } from "vitest"

import {
  chatMessagesToLLM,
  NEW_CONVERSATION_DRAFT_KEY,
  useChatStore,
} from "@/stores/chat-store"
import {
  getToolResultByteLength,
  resolveToolResultBudget,
} from "@/lib/tool-result-budget"

const TEST_EFFECTIVE_INPUT_TOKENS = 100_000
const TEST_TOOL_RESULT_BUDGET = resolveToolResultBudget(TEST_EFFECTIVE_INPUT_TOKENS)

describe("chat-store", () => {
  beforeEach(() => {
    useChatStore.getState().reset()
  })

  it("hydrates history and binds it to one case atomically", () => {
    const conversations = [
      { id: "older", title: "旧会话", createdAt: 1, updatedAt: 2 },
      { id: "latest", title: "新会话", createdAt: 3, updatedAt: 4 },
    ]
    const messages = [
      {
        id: "9100",
        role: "user" as const,
        content: "历史消息",
        timestamp: 5,
        conversationId: "latest",
      },
    ]

    useChatStore.getState().hydrateCaseHistory("E:/cases/demo", conversations, messages)

    expect(useChatStore.getState()).toMatchObject({
      conversations,
      messages,
      activeConversationId: "latest",
      persistenceCasePath: "E:/cases/demo",
      persistenceReady: true,
      persistenceRevision: 0,
      persistedRevision: 0,
      conversationRevisions: {},
      persistedConversationRevisions: {},
      manifestRevision: 0,
      persistedManifestRevision: 0,
    })
  })

  it("detaches persistence while resetting for a case switch", () => {
    useChatStore.getState().hydrateCaseHistory("E:/cases/demo", [], [])
    const boundGeneration = useChatStore.getState().persistenceGeneration

    useChatStore.getState().reset()

    expect(useChatStore.getState()).toMatchObject({
      conversations: [],
      messages: [],
      persistenceCasePath: null,
      persistenceReady: false,
      persistenceGeneration: boundGeneration + 1,
      persistenceRevision: 0,
      persistedRevision: 0,
    })
  })

  it("ignores a completed save from an obsolete case binding", () => {
    useChatStore.getState().hydrateCaseHistory("E:/cases/demo", [], [])
    useChatStore.getState().createConversation()
    const obsoleteGeneration = useChatStore.getState().persistenceGeneration

    useChatStore.getState().reset()
    useChatStore.getState().hydrateCaseHistory("E:/cases/demo", [], [])
    useChatStore.getState().createConversation()
    useChatStore.getState().markPersistenceSaved("E:/cases/demo", obsoleteGeneration, 1)

    expect(useChatStore.getState().persistedRevision).toBe(0)
  })

  it("reuses an empty conversation instead of creating unlimited blank history entries", () => {
    const first = useChatStore.getState().startNewConversation()
    const revisionAfterFirstCreation = useChatStore.getState().persistenceRevision
    const second = useChatStore.getState().startNewConversation()

    expect(first.created).toBe(true)
    expect(second).toEqual({
      conversationId: first.conversationId,
      created: false,
    })
    expect(useChatStore.getState().conversations).toHaveLength(1)
    expect(useChatStore.getState().persistenceRevision).toBe(revisionAfterFirstCreation)
  })

  it("allows a new conversation after the previous one has messages", () => {
    const first = useChatStore.getState().startNewConversation()
    useChatStore.getState().addMessageToConversation(
      first.conversationId,
      "user",
      "请分析合同。",
    )

    const second = useChatStore.getState().startNewConversation()

    expect(second.created).toBe(true)
    expect(second.conversationId).not.toBe(first.conversationId)
    expect(useChatStore.getState().conversations).toHaveLength(2)
  })

  it("keeps unsent drafts isolated by conversation until the case is reset", () => {
    const firstConversationId = useChatStore.getState().createConversation()
    const secondConversationId = useChatStore.getState().createConversation()

    useChatStore.getState().setConversationDraft(firstConversationId, "第一份未发送正文")
    useChatStore.getState().setConversationDraft(secondConversationId, "第二份未发送正文")

    expect(useChatStore.getState().conversationDrafts).toEqual({
      [firstConversationId]: "第一份未发送正文",
      [secondConversationId]: "第二份未发送正文",
    })

    useChatStore.getState().setConversationDraft(firstConversationId, "")
    expect(useChatStore.getState().conversationDrafts).toEqual({
      [secondConversationId]: "第二份未发送正文",
    })

    useChatStore.getState().reset()
    expect(useChatStore.getState().conversationDrafts).toEqual({})
  })

  it("keeps a draft before the first conversation is created", () => {
    useChatStore.getState().setConversationDraft(null, "首次对话草稿")

    expect(useChatStore.getState().conversationDrafts).toEqual({
      [NEW_CONVERSATION_DRAFT_KEY]: "首次对话草稿",
    })

    useChatStore.getState().setConversationDraft(null, "")
    expect(useChatStore.getState().conversationDrafts).toEqual({})
  })

  it("does not reuse an empty conversation that still has an unsent draft", () => {
    const firstConversationId = useChatStore.getState().createConversation()
    useChatStore.getState().setConversationDraft(firstConversationId, "保留这份草稿")

    const next = useChatStore.getState().startNewConversation()

    expect(next.created).toBe(true)
    expect(next.conversationId).not.toBe(firstConversationId)
  })

  it("returns to an existing empty conversation before creating another one", () => {
    const emptyConversationId = useChatStore.getState().createConversation()
    const populatedConversationId = useChatStore.getState().createConversation()
    useChatStore.getState().addMessageToConversation(
      populatedConversationId,
      "user",
      "已有内容",
    )

    const revisionBeforeSwitch = useChatStore.getState().persistenceRevision
    const manifestRevisionBeforeSwitch = useChatStore.getState().manifestRevision
    const result = useChatStore.getState().startNewConversation()

    expect(result).toEqual({
      conversationId: emptyConversationId,
      created: false,
    })
    expect(useChatStore.getState().activeConversationId).toBe(emptyConversationId)
    expect(useChatStore.getState().conversations).toHaveLength(2)
    expect(useChatStore.getState().persistenceRevision).toBe(revisionBeforeSwitch + 1)
    expect(useChatStore.getState().manifestRevision).toBe(manifestRevisionBeforeSwitch + 1)
  })

  it("tracks saved conversation and manifest revisions without hiding later edits", () => {
    useChatStore.getState().hydrateCaseHistory(
      "E:/cases/demo",
      [{ id: "conv", title: "会话", createdAt: 1, updatedAt: 1 }],
      [],
      "conv",
      {},
      ["conv"],
    )
    useChatStore.getState().addMessage("user", "第一版")
    const savedRevision = useChatStore.getState().persistenceRevision
    const savedConversationRevision = useChatStore.getState().conversationRevisions.conv
    const savedManifestRevision = useChatStore.getState().manifestRevision

    useChatStore.getState().addMessage("assistant", "第二版")
    useChatStore.getState().markPersistenceSaved(
      "E:/cases/demo",
      useChatStore.getState().persistenceGeneration,
      savedRevision,
      { conv: savedConversationRevision },
      savedManifestRevision,
    )

    expect(useChatStore.getState()).toMatchObject({
      persistedRevision: savedRevision,
      persistedConversationRevisions: { conv: savedConversationRevision },
      persistedManifestRevision: savedManifestRevision,
    })
    expect(useChatStore.getState().conversationRevisions.conv)
      .toBeGreaterThan(savedConversationRevision)
    expect(useChatStore.getState().manifestRevision)
      .toBeGreaterThan(savedManifestRevision)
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

  it("stores verified assistant display content without changing LLM history content", () => {
    const conversationId = useChatStore.getState().createConversation()
    const messageId = useChatStore.getState().addMessageToConversation(
      conversationId,
      "assistant",
      "根据《民法典》第二条。",
      { parts: [{ type: "text", text: "根据《民法典》第二条。" }] },
    )!
    const revisionBefore = useChatStore.getState().persistenceRevision

    expect(useChatStore.getState().replaceAssistantMessageDisplayContent(
      messageId,
      "根据《民法典》第二条。",
      "根据《民法典》第二条。\n\n```pkulaw-verification\n{}\n```",
    )).toBe(true)

    expect(useChatStore.getState().messages[0]).toMatchObject({
      content: "根据《民法典》第二条。",
      displayContent: "根据《民法典》第二条。\n\n```pkulaw-verification\n{}\n```",
      parts: [{
        type: "text",
        text: "根据《民法典》第二条。\n\n```pkulaw-verification\n{}\n```",
      }],
    })
    expect(useChatStore.getState().persistenceRevision).toBe(revisionBefore + 1)
    expect(chatMessagesToLLM(
      useChatStore.getState().messages,
      TEST_EFFECTIVE_INPUT_TOKENS,
    )).toEqual([
      { role: "assistant", content: "根据《民法典》第二条。", tool_calls: undefined, thinkingBlocks: undefined },
    ])
    expect(useChatStore.getState().replaceAssistantMessageDisplayContent(
      messageId,
      "旧内容",
      "不应写入",
    )).toBe(false)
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
          outcome: {
            status: "cancelled",
            recoveryAction: "none",
            failureKind: "cancelled",
          },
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
          outcome: {
            status: "cancelled",
            recoveryAction: "none",
            failureKind: "cancelled",
          },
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

  it("keeps what a cancelled tool already reported instead of blanking it", () => {
    // Stop is the only way to interrupt a long run, so this is the normal
    // ending for one. Overwriting the outcome with three bare fields erased the
    // page coverage, OCR cache stats and resume progress the tool had published.
    const conversationId = useChatStore.getState().createConversation()
    useChatStore.setState({
      messages: [{
        id: "m1",
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        conversationId,
        toolCalls: [{
          id: "batch",
          name: "run_batch_analysis",
          arguments: {},
          startedAt: Date.now(),
          outcome: {
            status: "partial",
            recoveryAction: "resume",
            path: "/cases/demo/materials/案卷.pdf",
            totalPages: 27,
            completedPages: 12,
            diagnostics: {
              resumedTaskId: "batch-2eb3186a",
              resumedAnalysedWindows: 1,
              resumedAnalysedPages: 12,
              checkpointHitPages: 27,
              requestedPages: 27,
            },
          },
        }],
        parts: [{
          type: "tool",
          toolCallId: "batch",
          name: "run_batch_analysis",
          status: "running",
          outcome: {
            status: "partial",
            recoveryAction: "resume",
            path: "/cases/demo/materials/案卷.pdf",
            diagnostics: { resumedTaskId: "batch-2eb3186a" },
          },
        }],
      }],
    })

    useChatStore.getState().failPendingToolCallsInConversation(conversationId, "aborted")

    const message = useChatStore.getState().messages[0]
    expect(message?.toolCalls?.[0]?.outcome).toMatchObject({
      status: "cancelled",
      failureKind: "cancelled",
      recoveryAction: "resume",
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 27,
      completedPages: 12,
      diagnostics: { resumedTaskId: "batch-2eb3186a", resumedAnalysedPages: 12 },
    })
    const toolPart = message?.parts?.[0]
    expect(toolPart?.type === "tool" ? toolPart.outcome : undefined).toMatchObject({
      status: "cancelled",
      path: "/cases/demo/materials/案卷.pdf",
      diagnostics: { resumedTaskId: "batch-2eb3186a" },
    })
  })

  it("keeps an application part when a stopped run produced no answer text", () => {
    // A run stopped mid-tool has nothing written yet; discarding the message on
    // empty text also discarded the coverage card that records what the tools
    // did manage to read.
    const conversationId = useChatStore.getState().createConversation()
    useChatStore.getState().setStreaming(true, conversationId)
    useChatStore.getState().finalizeStream(
      "",
      {
        parts: [{
          type: "document_coverage",
          coverage: [{
            path: "/cases/demo/materials/案卷.pdf",
            totalPages: 27,
            coveredPageRanges: [{ startPage: 1, endPage: 12 }],
            missingPages: [],
            coveredByteRanges: [],
            status: "cancelled",
          }],
        }],
      },
      conversationId,
    )

    const message = useChatStore.getState().messages.at(-1)
    expect(message?.parts?.[0]).toMatchObject({ type: "document_coverage" })
    expect(useChatStore.getState().isStreaming).toBe(false)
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
    ], TEST_EFFECTIVE_INPUT_TOKENS)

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
    ], TEST_EFFECTIVE_INPUT_TOKENS)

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
    ], TEST_EFFECTIVE_INPUT_TOKENS)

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
    const largeResult = "案情".repeat(TEST_TOOL_RESULT_BUDGET.perResultBytes)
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
    ], TEST_EFFECTIVE_INPUT_TOKENS)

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
    const largeResult = "案情".repeat(TEST_TOOL_RESULT_BUDGET.perResultBytes)
    const messages = chatMessagesToLLM([
      {
        id: "m1",
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        conversationId: "conv",
        toolCalls: Array.from({ length: 10 }, (_, index) => ({
          id: `tool-${index}`,
          name: "read_file",
          arguments: { path: `materials/${index}.md` },
          refId: `ref-abc1234${index}`,
          result: largeResult,
          startedAt: Date.now(),
          endedAt: Date.now(),
        })),
      },
    ], 10_000)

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
    ], TEST_EFFECTIVE_INPUT_TOKENS)

    const assistantMessage = messages.find((message) => message.role === "assistant")
    const toolMessages = messages.filter((message) => message.role === "tool")

    expect(assistantMessage?.tool_calls?.map((toolCall) => toolCall.id)).toEqual(["done"])
    expect(toolMessages.map((message) => message.tool_call_id)).toEqual(["done"])
  })

  it("keeps total historical tool result content within the LLM history budget", () => {
    const largeResult = "案情".repeat(TEST_TOOL_RESULT_BUDGET.perResultBytes)
    const sourceMessages = Array.from({ length: 10 }, (_, index) => ({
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

    const messages = chatMessagesToLLM(sourceMessages, TEST_EFFECTIVE_INPUT_TOKENS)
    const toolMessages = messages.filter((message) => message.role === "tool")
    const totalBudgetedToolResultBytes = toolMessages
      .filter((message) => !message.content.startsWith("<omitted_tool_result"))
      .reduce(
      (total, message) => total + getToolResultByteLength(message.content),
      0,
    )

    expect(totalBudgetedToolResultBytes).toBeLessThanOrEqual(TEST_TOOL_RESULT_BUDGET.totalBytes)

    const omittedToolMessage = toolMessages.find(
      (message) => message.content.startsWith("<omitted_tool_result"),
    )
    const newestToolMessage = toolMessages.find((message) => message.tool_call_id === "tool-10")
    const newestSummary = JSON.parse(newestToolMessage?.content ?? "{}") as {
      truncated?: boolean
      preview?: string
    }

    expect(omittedToolMessage?.content).toContain("<omitted_tool_result")
    expect(omittedToolMessage?.content).toContain("args_summary=\"materials/")
    expect(newestSummary.truncated).toBe(true)
    expect(newestSummary.preview).toBeTruthy()

    const toolResultIds = new Set(toolMessages.map((message) => message.tool_call_id))
    for (const message of messages) {
      for (const toolCall of message.tool_calls ?? []) {
        expect(toolResultIds.has(toolCall.id)).toBe(true)
      }
    }
  })

  it("does not resend display-only system notices as privileged LLM messages", () => {
    const messages = chatMessagesToLLM([
      {
        id: "system-1",
        role: "system",
        content: "请求失败：网络错误",
        timestamp: 1,
        conversationId: "conv",
      },
      {
        id: "user-1",
        role: "user",
        content: "继续分析",
        timestamp: 2,
        conversationId: "conv",
      },
    ], TEST_EFFECTIVE_INPUT_TOKENS)

    expect(messages).toEqual([{ role: "user", content: "继续分析" }])
  })

  it("does not create an orphan assistant message after its streaming conversation is deleted", () => {
    const conversationId = useChatStore.getState().createConversation()
    useChatStore.getState().setStreaming(true, conversationId)
    useChatStore.getState().deleteConversation(conversationId)
    useChatStore.getState().finalizeStream("迟到的流式内容", undefined, conversationId)

    expect(useChatStore.getState().messages).toEqual([])
    expect(useChatStore.getState().isStreaming).toBe(false)
  })

  it("tracks parallel streaming statuses independently", () => {
    const state = useChatStore.getState()
    state.setStreamingStatus("call-1", "正在读取 合同一.pdf")
    state.setStreamingStatus("call-2", "正在读取 合同二.pdf")

    expect(useChatStore.getState().streamingStatusById).toEqual({
      "call-1": "正在读取 合同一.pdf",
      "call-2": "正在读取 合同二.pdf",
    })

    state.clearStreamingStatus("call-1")
    expect(useChatStore.getState().streamingStatusById).toEqual({
      "call-2": "正在读取 合同二.pdf",
    })

    state.clearStreamingStatus()
    expect(useChatStore.getState().streamingStatusById).toEqual({})
  })
})
