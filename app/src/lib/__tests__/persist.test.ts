import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Conversation, DisplayMessage } from "@/stores/chat-store"
import type { MessagePart } from "@/lib/message-parts"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  deleteFile: vi.fn(),
  listDirectory: vi.fn(),
  readJsonFile: vi.fn(),
  writeJsonFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  deleteFile: mocks.deleteFile,
  listDirectory: mocks.listDirectory,
}))

vi.mock("@/lib/json-file-store", () => ({
  readJsonFile: mocks.readJsonFile,
  writeJsonFile: mocks.writeJsonFile,
}))

import { loadChatHistory, saveChatHistory } from "@/lib/persist"

const conversations: Conversation[] = [
  { id: "conv-1", title: "会话一", createdAt: 1, updatedAt: 2 },
]

const messages: DisplayMessage[] = [
  {
    id: "message-1",
    role: "user",
    content: "你好",
    timestamp: 3,
    conversationId: "conv-1",
  },
]

describe("chat v3 persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createDirectory.mockResolvedValue(undefined)
    mocks.deleteFile.mockResolvedValue(undefined)
    mocks.listDirectory.mockResolvedValue([])
    mocks.writeJsonFile.mockResolvedValue(undefined)
  })

  it("writes the message snapshot before committing the manifest", async () => {
    await saveChatHistory("E:\\cases\\demo", conversations, messages)

    expect(mocks.createDirectory).toHaveBeenCalledWith("E:/cases/demo/.zhenguo/chats/v3")
    expect(mocks.writeJsonFile.mock.calls).toEqual([
      [
        "E:/cases/demo/.zhenguo/chats/v3/conv-1.json",
        {
          schemaVersion: 3,
          conversationId: "conv-1",
          messages,
        },
      ],
      [
        "E:/cases/demo/.zhenguo/conversations.json",
        {
          schemaVersion: 3,
          conversations,
          activeConversationId: "conv-1",
        },
      ],
    ])
  })

  it("does not overwrite conversation files that have not been loaded", async () => {
    const allConversations = [
      ...conversations,
      { id: "conv-2", title: "会话二", createdAt: 4, updatedAt: 5 },
    ]
    await saveChatHistory("/cases/demo", allConversations, messages, {
      loadedConversationIds: ["conv-1"],
      activeConversationId: "conv-1",
    })

    expect(mocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/chats/v3/conv-1.json",
      expect.any(Object),
    )
    expect(mocks.writeJsonFile).not.toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/chats/v3/conv-2.json",
      expect.anything(),
    )
  })

  it("prunes unreferenced v3 conversation files only after committing the manifest", async () => {
    mocks.listDirectory.mockResolvedValue([
      {
        name: "conv-1.json",
        path: "/cases/demo/.zhenguo/chats/v3/conv-1.json",
        is_dir: false,
      },
      {
        name: "deleted-conversation.json",
        path: "/cases/demo/.zhenguo/chats/v3/deleted-conversation.json",
        is_dir: false,
      },
      {
        name: "deleted-conversation.json.bak",
        path: "/cases/demo/.zhenguo/chats/v3/deleted-conversation.json.bak",
        is_dir: false,
      },
    ])

    await saveChatHistory("/cases/demo", conversations, messages)

    expect(mocks.deleteFile).toHaveBeenCalledOnce()
    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/chats/v3/deleted-conversation.json",
    )
    const manifestWriteOrder = mocks.writeJsonFile.mock.invocationCallOrder[1]!
    expect(mocks.deleteFile.mock.invocationCallOrder[0]).toBeGreaterThan(manifestWriteOrder)
  })

  it("loads only the active conversation referenced by the v3 manifest", async () => {
    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 3, activeConversationId: "conv-1", conversations }
      }
      if (path.endsWith("chats/v3/conv-1.json")) {
        return { schemaVersion: 3, conversationId: "conv-1", messages }
      }
      throw new Error(`Unexpected path: ${path}`)
    })

    await expect(loadChatHistory("/cases/demo")).resolves.toMatchObject({
      conversations,
      messages,
      activeConversationId: "conv-1",
      compactionCheckpoints: {},
      loadedConversationIds: ["conv-1"],
    })
  })

  it("rejects a v3 manifest whose committed conversation file is missing", async () => {
    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 3, activeConversationId: "conv-1", conversations }
      }
      return null
    })

    await expect(loadChatHistory("/cases/demo"))
      .rejects.toThrow("聊天快照不完整")
  })

  it("rejects messages stored under the wrong v3 conversation file", async () => {
    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 3, activeConversationId: "conv-1", conversations }
      }
      return {
        schemaVersion: 3,
        conversationId: "conv-1",
        messages: [{ ...messages[0], conversationId: "conv-other" }],
      }
    })

    await expect(loadChatHistory("/cases/demo"))
      .rejects.toThrow("不属于会话 conv-1")
  })

  it("keeps custom skill snapshots while remaining compatible with old skill history", async () => {
    const skillMessages: DisplayMessage[] = [
      {
        ...messages[0]!,
        id: "old-skill",
        skillMeta: {
          skillId: "legacy-skill",
          defaultFilename: "legacy-result",
          defaultTarget: "notes",
        },
      },
      {
        ...messages[0]!,
        id: "snapshot-skill",
        skillMeta: {
          skillId: "user-skill",
          skillName: "庭审提纲",
          systemAddon: "只使用已引用材料。",
          defaultFilename: "hearing-outline",
          defaultTarget: "drafts",
          folderCoverage: {
            mode: "retrieval",
            label: "相关材料分析",
            status: "completed",
            total: 10,
            completed: 2,
            failed: 0,
            skipped: 8,
            pending: 0,
            completeCoverage: false,
            userConfirmedSkipped: true,
          },
        },
      },
    ]
    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 2, revision: "a", conversations }
      }
      return skillMessages
    })

    const loaded = await loadChatHistory("/cases/demo")

    expect(loaded.messages[0]?.skillMeta).toEqual({
      skillId: "legacy-skill",
      defaultFilename: "legacy-result",
      defaultTarget: "notes",
    })
    expect(loaded.messages[1]?.skillMeta).toEqual(expect.objectContaining({
      skillName: "庭审提纲",
      systemAddon: "只使用已引用材料。",
      folderCoverage: expect.objectContaining({
        label: "相关材料分析",
        completed: 2,
        pending: 0,
      }),
    }))
  })

  it("persists valid model snapshots and drops invalid legacy metadata", async () => {
    const modelMessages = [
      {
        ...messages[0]!,
        id: "assistant-with-model",
        role: "assistant" as const,
        modelMeta: {
          providerId: "openai" as const,
          modelId: "gpt-5.6-terra",
          effortLevel: "xhigh" as const,
        },
      },
      {
        ...messages[0]!,
        id: "assistant-with-invalid-model",
        role: "assistant" as const,
        modelMeta: {
          providerId: "unknown-provider",
          modelId: "unknown-model",
        },
      },
    ] as unknown as DisplayMessage[]

    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 2, revision: "a", conversations }
      }
      return modelMessages
    })

    const loaded = await loadChatHistory("/cases/demo")

    expect(loaded.messages[0]?.modelMeta).toEqual({
      providerId: "openai",
      modelId: "gpt-5.6-terra",
      effortLevel: "xhigh",
    })
    expect(loaded.messages[1]?.modelMeta).toBeUndefined()

    mocks.readJsonFile.mockResolvedValue(null)
    await saveChatHistory("/cases/demo", conversations, modelMessages)

    const snapshot = (mocks.writeJsonFile.mock.calls[0]?.[1] as { messages: DisplayMessage[] }).messages
    expect(snapshot[0]?.modelMeta).toEqual({
      providerId: "openai",
      modelId: "gpt-5.6-terra",
      effortLevel: "xhigh",
    })
    expect(snapshot[1]?.modelMeta).toBeUndefined()
  })

  it("round-trips optional LLM usage and normalizes invalid legacy values", async () => {
    const usageMessages = [
      {
        ...messages[0]!,
        id: "assistant-with-usage",
        role: "assistant" as const,
        usage: { inputTokens: 123.9, outputTokens: 45.2 },
      },
      {
        ...messages[0]!,
        id: "assistant-with-invalid-usage",
        role: "assistant" as const,
        usage: { inputTokens: Number.NaN, outputTokens: -5 },
      },
    ]
    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 2, revision: "a", conversations }
      }
      return usageMessages
    })

    const loaded = await loadChatHistory("/cases/demo")
    expect(loaded.messages[0]?.usage).toEqual({ inputTokens: 123, outputTokens: 45 })
    expect(loaded.messages[1]?.usage).toEqual({ inputTokens: undefined, outputTokens: 0 })

    mocks.readJsonFile.mockResolvedValue(null)
    await saveChatHistory("/cases/demo", conversations, usageMessages)
    const snapshot = (mocks.writeJsonFile.mock.calls[0]?.[1] as { messages: DisplayMessage[] }).messages
    expect(snapshot[0]?.usage).toEqual({ inputTokens: 123, outputTokens: 45 })
  })

  it("rejects an incomplete committed snapshot instead of returning empty chat", async () => {
    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 2, revision: "a", conversations }
      }
      return null
    })

    await expect(loadChatHistory("/cases/demo"))
      .rejects.toThrow("聊天快照不完整")
  })

  it("persists bounded structured analysis payloads and degrades oversized ones", async () => {
    mocks.readJsonFile.mockResolvedValue(null)
    const withAnalysis: DisplayMessage[] = [
      {
        ...messages[0]!,
        parts: [
          {
            type: "analysis_result",
            resultId: "small",
            analysisType: "contract_review",
            summary: "small",
            payload: { type: "contract_review", findings: ["事实"] },
          },
          {
            type: "analysis_result",
            resultId: "large",
            analysisType: "timeline_extraction",
            summary: "large",
            payload: { type: "timeline_extraction", body: "大".repeat(300_000) },
          },
        ],
      },
    ]

    await saveChatHistory("/cases/demo", conversations, withAnalysis)

    const snapshot = (mocks.writeJsonFile.mock.calls[0]?.[1] as { messages: DisplayMessage[] }).messages
    expect(snapshot[0]?.parts?.[0]).toEqual(expect.objectContaining({
      resultId: "small",
      payload: expect.objectContaining({ type: "contract_review" }),
    }))
    expect(snapshot[0]?.parts?.[1]).toEqual({
      type: "analysis_result",
      resultId: "large",
      analysisType: "timeline_extraction",
      summary: "large",
    })
  })

  it("persists complete histories without the legacy 100-message truncation", async () => {
    const longHistory = Array.from({ length: 150 }, (_, index) => ({
      ...messages[0]!,
      id: `message-${index + 1}`,
      timestamp: index + 1,
    }))

    await saveChatHistory("/cases/demo", conversations, longHistory)

    const file = mocks.writeJsonFile.mock.calls[0]?.[1] as { messages: DisplayMessage[] }
    expect(file.messages).toHaveLength(150)
  })

  it("stores compaction checkpoints but drops ephemeral tool-result refs", async () => {
    const checkpoint = {
      schemaVersion: 1 as const,
      summary: "历史摘要",
      summarizedThroughMessageId: "message-1",
      summarizedThroughTimestamp: 3,
      sourceMessageCount: 1,
      createdAt: 10,
      updatedAt: 11,
      providerId: "openai" as const,
      modelId: "gpt-5.6-luna",
      strategy: "model" as const,
    }
    const withRef: DisplayMessage[] = [{
      ...messages[0]!,
      role: "assistant",
      toolCalls: [{
        id: "call-1",
        name: "read_file",
        arguments: { path: "materials/a.md" },
        refId: "ref-ephemeral",
        result: "content",
        outcome: {
          status: "partial",
          recoveryAction: "preprocess_then_resume",
          failureKind: "ocr_incomplete",
          path: "materials/a.pdf",
          missingPages: [2],
        },
        startedAt: 1,
        endedAt: 2,
      }],
      parts: [{
        type: "tool",
        toolCallId: "call-1",
        name: "read_file",
        status: "completed",
        outcome: {
          status: "partial",
          recoveryAction: "preprocess_then_resume",
          missingPages: [2],
        },
      }],
    }]

    await saveChatHistory("/cases/demo", conversations, withRef, {
      compactionCheckpoints: { "conv-1": checkpoint },
    })

    const file = mocks.writeJsonFile.mock.calls[0]?.[1] as {
      compactionCheckpoint?: typeof checkpoint
      messages: DisplayMessage[]
    }
    expect(file.compactionCheckpoint).toEqual(checkpoint)
    expect(file.messages[0]?.toolCalls?.[0]?.refId).toBeUndefined()
    expect(file.messages[0]?.toolCalls?.[0]?.outcome).toMatchObject({
      status: "partial",
      missingPages: [2],
    })
    expect(file.messages[0]?.parts?.[0]).toMatchObject({
      type: "tool",
      outcome: { status: "partial", missingPages: [2] },
    })
  })

  it("sanitizes persisted document coverage and drops unusable entries", async () => {
    mocks.readJsonFile.mockResolvedValue(null)
    const withCoverage = [{
      ...messages[0]!,
      role: "assistant" as const,
      parts: [{
        type: "document_coverage" as const,
        coverage: [
          {
            path: "/cases/demo/materials/案卷.pdf",
            totalPages: 5,
            coveredPageRanges: [{ startPage: 1, endPage: 99 }],
            missingPages: [2, 8],
            coveredByteRanges: [],
            status: "partial" as const,
          },
          {
            path: "",
            coveredPageRanges: [],
            missingPages: [],
            coveredByteRanges: [],
            status: "completed" as const,
          },
        ],
      }],
    }]

    await saveChatHistory("/cases/demo", conversations, withCoverage)

    const file = mocks.writeJsonFile.mock.calls[0]?.[1] as { messages: DisplayMessage[] }
    expect(file.messages[0]?.parts).toEqual([{
      type: "document_coverage",
      coverage: [{
        path: "/cases/demo/materials/案卷.pdf",
        totalPages: 5,
        coveredPageRanges: [{ startPage: 1, endPage: 5 }],
        missingPages: [],
        coveredByteRanges: [],
        status: "partial",
      }],
    }])
  })

  it("recovers an outcome for legacy tool parts from the stored result", async () => {
    mocks.readJsonFile.mockResolvedValue(null)
    const legacy = [{
      ...messages[0]!,
      role: "assistant" as const,
      // Written before ToolOutcome existed: the part carries no outcome.
      parts: [{
        type: "tool" as const,
        toolCallId: "call-1",
        name: "run_batch_analysis",
        status: "completed" as const,
      }],
      toolCalls: [{
        id: "call-1",
        name: "run_batch_analysis",
        arguments: { scope: "file", path: "/cases/demo/materials/案卷.pdf" },
        result: JSON.stringify({
          taskId: "batch-legacy",
          status: "partial",
          completedFiles: 0,
          failedFiles: 1,
          pendingFiles: 0,
          canResume: true,
        }),
        startedAt: 0,
        endedAt: 1,
      }],
    }]

    await saveChatHistory("/cases/demo", conversations, legacy)

    const file = mocks.writeJsonFile.mock.calls[0]?.[1] as { messages: DisplayMessage[] }
    const part = file.messages[0]?.parts?.[0] as Extract<MessagePart, { type: "tool" }>
    expect(part.outcome?.status).toBe("partial")
    expect(part.outcome?.scope).toBe("file")
    expect(part.outcome?.taskId).toBe("batch-legacy")
  })

  it("leaves a legacy tool part neutral when the stored result was truncated", async () => {
    mocks.readJsonFile.mockResolvedValue(null)
    // A truncated payload parses as the truncation envelope, so `status` is
    // absent — inferring from it would mislabel a finished task as unfinished.
    const legacy = [{
      ...messages[0]!,
      role: "assistant" as const,
      parts: [{
        type: "tool" as const,
        toolCallId: "call-2",
        name: "run_batch_analysis",
        status: "completed" as const,
      }],
      toolCalls: [{
        id: "call-2",
        name: "run_batch_analysis",
        arguments: { scope: "file", path: "/cases/demo/materials/案卷.pdf" },
        result: JSON.stringify({
          truncated: true,
          tool: "run_batch_analysis",
          originalBytes: 999_999,
          preview: "{\"taskId\":\"batch-big\",\"status\":\"comp",
        }),
        startedAt: 0,
        endedAt: 1,
      }],
    }]

    await saveChatHistory("/cases/demo", conversations, legacy)

    const file = mocks.writeJsonFile.mock.calls[0]?.[1] as { messages: DisplayMessage[] }
    const part = file.messages[0]?.parts?.[0] as Extract<MessagePart, { type: "tool" }>
    expect(part.outcome).toBeUndefined()
  })
})
