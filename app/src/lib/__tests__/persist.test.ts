import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Conversation, DisplayMessage } from "@/stores/chat-store"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  deleteFile: vi.fn(),
  readJsonFile: vi.fn(),
  writeJsonFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  deleteFile: mocks.deleteFile,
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

describe("chat A/B snapshots", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createDirectory.mockResolvedValue(undefined)
    mocks.deleteFile.mockResolvedValue(undefined)
    mocks.writeJsonFile.mockResolvedValue(undefined)
  })

  it("writes the message snapshot before committing the manifest", async () => {
    mocks.readJsonFile.mockResolvedValue(null)

    await saveChatHistory("E:\\cases\\demo", conversations, messages)

    expect(mocks.deleteFile).toHaveBeenCalledWith("E:/cases/demo/.zhenguo/chats/a")
    expect(mocks.createDirectory).toHaveBeenCalledWith("E:/cases/demo/.zhenguo/chats/a")
    expect(mocks.writeJsonFile.mock.calls).toEqual([
      ["E:/cases/demo/.zhenguo/chats/a/conv-1.json", messages],
      [
        "E:/cases/demo/.zhenguo/conversations.json",
        {
          schemaVersion: 2,
          revision: "a",
          conversations,
        },
      ],
    ])
  })

  it("alternates revisions so the prior complete snapshot remains available", async () => {
    mocks.readJsonFile.mockResolvedValue({
      schemaVersion: 2,
      revision: "a",
      conversations,
    })

    await saveChatHistory("/cases/demo", conversations, messages)

    expect(mocks.deleteFile).toHaveBeenCalledWith("/cases/demo/.zhenguo/chats/b")
    expect(mocks.writeJsonFile).toHaveBeenLastCalledWith(
      "/cases/demo/.zhenguo/conversations.json",
      expect.objectContaining({ revision: "b" }),
    )
  })

  it("loads only the revision referenced by the committed manifest", async () => {
    mocks.readJsonFile.mockImplementation(async (path: string) => {
      if (path.endsWith("conversations.json")) {
        return { schemaVersion: 2, revision: "b", conversations }
      }
      if (path.endsWith("chats/b/conv-1.json")) {
        return messages
      }
      throw new Error(`Unexpected path: ${path}`)
    })

    await expect(loadChatHistory("/cases/demo")).resolves.toEqual({
      conversations,
      messages,
    })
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

    const snapshot = mocks.writeJsonFile.mock.calls[0]?.[1] as DisplayMessage[]
    expect(snapshot[0]?.modelMeta).toEqual({
      providerId: "openai",
      modelId: "gpt-5.6-terra",
      effortLevel: "xhigh",
    })
    expect(snapshot[1]?.modelMeta).toBeUndefined()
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

    const snapshot = mocks.writeJsonFile.mock.calls[0]?.[1] as DisplayMessage[]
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
})
