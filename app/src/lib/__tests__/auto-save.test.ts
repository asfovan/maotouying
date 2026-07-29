import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listener: undefined as ((state: {
    isStreaming: boolean
    persistenceCasePath: string | null
    persistenceReady: boolean
    persistenceGeneration: number
    persistenceRevision: number
    persistedRevision: number
    conversationRevisions: Record<string, number>
    persistedConversationRevisions: Record<string, number>
    manifestRevision: number
    persistedManifestRevision: number
    conversations: Array<{ id: string }>
    messages: Array<{ id: string }>
    activeConversationId: string | null
    compactionCheckpoints: Record<string, unknown>
    loadedConversationIds: string[]
  }) => void) | undefined,
  unsubscribe: vi.fn(),
  currentCase: { path: "/cases/a" } as { path: string } | null,
  saveChatHistory: vi.fn(async () => {}),
  markPersistenceSaved: vi.fn(),
}))

vi.mock("@/stores/chat-store", () => ({
  useChatStore: {
    subscribe: (listener: typeof mocks.listener) => {
      mocks.listener = listener
      return mocks.unsubscribe
    },
    getState: () => ({ markPersistenceSaved: mocks.markPersistenceSaved }),
  },
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({ currentCase: mocks.currentCase }),
  },
}))

vi.mock("@/lib/persist", () => ({
  saveChatHistory: mocks.saveChatHistory,
}))

import { setupAutoSave } from "@/lib/auto-save"

describe("setupAutoSave", () => {
  function chatState(overrides: Partial<Parameters<NonNullable<typeof mocks.listener>>[0]> = {}) {
    return {
      isStreaming: false,
      persistenceCasePath: "/cases/a",
      persistenceReady: true,
      persistenceGeneration: 3,
      persistenceRevision: 1,
      persistedRevision: 0,
      conversationRevisions: { "conv-a": 1 },
      persistedConversationRevisions: { "conv-a": 0 },
      manifestRevision: 1,
      persistedManifestRevision: 0,
      conversations: [{ id: "conv-a" }],
      messages: [{ id: "message-a" }],
      activeConversationId: "conv-a",
      compactionCheckpoints: {},
      loadedConversationIds: ["conv-a"],
      ...overrides,
    }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mocks.currentCase = { path: "/cases/a" }
    mocks.listener = undefined
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("captures the case path with the chat snapshot", async () => {
    const dispose = setupAutoSave()
    mocks.listener?.(chatState())

    mocks.currentCase = { path: "/cases/b" }
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).toHaveBeenCalledWith(
      "/cases/a",
      [{ id: "conv-a" }],
      [{ id: "message-a" }],
      {
        activeConversationId: "conv-a",
        compactionCheckpoints: {},
        loadedConversationIds: ["conv-a"],
        conversationIdsToWrite: ["conv-a"],
      },
    )
    expect(mocks.markPersistenceSaved).toHaveBeenCalledWith(
      "/cases/a",
      3,
      1,
      { "conv-a": 1 },
      1,
    )
    dispose()
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it("does not save the empty reset used while switching cases", async () => {
    const dispose = setupAutoSave()

    mocks.listener?.(chatState({
      persistenceCasePath: null,
      persistenceReady: false,
      persistenceGeneration: 4,
      persistenceRevision: 0,
      persistedRevision: 0,
      conversations: [],
      messages: [],
    }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).not.toHaveBeenCalled()
    dispose()
  })

  it("does not overwrite history when loading failed and the store remains unbound", async () => {
    const dispose = setupAutoSave()

    mocks.listener?.(chatState({
      persistenceCasePath: null,
      persistenceReady: false,
      conversations: [],
      messages: [],
    }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).not.toHaveBeenCalled()
    dispose()
  })

  it("starts saving only after a hydrated case becomes dirty", async () => {
    const dispose = setupAutoSave()

    mocks.listener?.(chatState({ persistenceRevision: 0, persistedRevision: 0 }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.saveChatHistory).not.toHaveBeenCalled()

    mocks.listener?.(chatState({ persistenceRevision: 1, persistedRevision: 0 }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).toHaveBeenCalledOnce()
    dispose()
  })

  it("saves an explicitly emptied conversation list after hydration", async () => {
    const dispose = setupAutoSave()

    mocks.listener?.(chatState({
      persistenceRevision: 2,
      persistedRevision: 1,
      conversations: [],
      messages: [],
      loadedConversationIds: [],
      conversationRevisions: {},
      persistedConversationRevisions: {},
      manifestRevision: 2,
      persistedManifestRevision: 1,
    }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).toHaveBeenCalledWith("/cases/a", [], [], {
      activeConversationId: "conv-a",
      compactionCheckpoints: {},
      loadedConversationIds: [],
      conversationIdsToWrite: [],
    })
    expect(mocks.markPersistenceSaved).toHaveBeenCalledWith(
      "/cases/a",
      3,
      2,
      {},
      2,
    )
    dispose()
  })

  it("writes only loaded conversations whose content revision changed", async () => {
    const dispose = setupAutoSave()

    mocks.listener?.(chatState({
      persistenceRevision: 7,
      persistedRevision: 6,
      conversations: [{ id: "conv-a" }, { id: "conv-b" }, { id: "conv-c" }],
      loadedConversationIds: ["conv-a", "conv-b"],
      conversationRevisions: { "conv-a": 4, "conv-b": 2, "conv-c": 8 },
      persistedConversationRevisions: { "conv-a": 3, "conv-b": 2, "conv-c": 0 },
      manifestRevision: 5,
      persistedManifestRevision: 4,
    }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).toHaveBeenCalledWith(
      "/cases/a",
      [{ id: "conv-a" }, { id: "conv-b" }, { id: "conv-c" }],
      [{ id: "message-a" }],
      expect.objectContaining({
        loadedConversationIds: ["conv-a", "conv-b"],
        conversationIdsToWrite: ["conv-a"],
      }),
    )
    expect(mocks.markPersistenceSaved).toHaveBeenCalledWith(
      "/cases/a",
      3,
      7,
      { "conv-a": 4 },
      5,
    )
    dispose()
  })

  it("can persist a manifest-only change without rewriting conversation files", async () => {
    const dispose = setupAutoSave()

    mocks.listener?.(chatState({
      persistenceRevision: 2,
      persistedRevision: 1,
      conversationRevisions: { "conv-a": 1 },
      persistedConversationRevisions: { "conv-a": 1 },
      manifestRevision: 2,
      persistedManifestRevision: 1,
    }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).toHaveBeenCalledWith(
      "/cases/a",
      [{ id: "conv-a" }],
      [{ id: "message-a" }],
      expect.objectContaining({ conversationIdsToWrite: [] }),
    )
    expect(mocks.markPersistenceSaved).toHaveBeenCalledWith(
      "/cases/a",
      3,
      2,
      {},
      2,
    )
    dispose()
  })

  it("rejects chat state bound to a different case", async () => {
    const dispose = setupAutoSave()

    mocks.listener?.(chatState({ persistenceCasePath: "/cases/b" }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).not.toHaveBeenCalled()
    dispose()
  })
})
