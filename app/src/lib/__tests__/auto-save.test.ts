import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listener: undefined as ((state: {
    isStreaming: boolean
    persistenceCasePath: string | null
    persistenceReady: boolean
    persistenceGeneration: number
    persistenceRevision: number
    persistedRevision: number
    conversations: Array<{ id: string }>
    messages: Array<{ id: string }>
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
      conversations: [{ id: "conv-a" }],
      messages: [{ id: "message-a" }],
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
    )
    expect(mocks.markPersistenceSaved).toHaveBeenCalledWith("/cases/a", 3, 1)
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
    }))
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).toHaveBeenCalledWith("/cases/a", [], [])
    expect(mocks.markPersistenceSaved).toHaveBeenCalledWith("/cases/a", 3, 2)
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
