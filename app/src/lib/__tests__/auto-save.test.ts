import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listener: undefined as ((state: {
    isStreaming: boolean
    conversations: Array<{ id: string }>
    messages: Array<{ id: string }>
  }) => void) | undefined,
  unsubscribe: vi.fn(),
  currentCase: { path: "/cases/a" } as { path: string } | null,
  saveChatHistory: vi.fn(async () => {}),
}))

vi.mock("@/stores/chat-store", () => ({
  useChatStore: {
    subscribe: (listener: typeof mocks.listener) => {
      mocks.listener = listener
      return mocks.unsubscribe
    },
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
    mocks.listener?.({
      isStreaming: false,
      conversations: [{ id: "conv-a" }],
      messages: [{ id: "message-a" }],
    })

    mocks.currentCase = { path: "/cases/b" }
    await vi.advanceTimersByTimeAsync(2000)

    expect(mocks.saveChatHistory).toHaveBeenCalledWith(
      "/cases/a",
      [{ id: "conv-a" }],
      [{ id: "message-a" }],
    )
    dispose()
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1)
  })
})
