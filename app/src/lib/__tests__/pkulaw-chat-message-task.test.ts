import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  showToast: vi.fn(),
  showErrorToast: vi.fn(),
}))

vi.mock("@/lib/pkulaw-document-actions", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/pkulaw-document-actions")>(),
  verifyPkulawMarkdownProvisions: mocks.verify,
}))

vi.mock("@/lib/llm-config", () => ({
  validateChatLlmConfig: vi.fn(() => null),
}))

vi.mock("@/stores/toast-store", () => ({
  showToast: mocks.showToast,
  showErrorToast: mocks.showErrorToast,
}))

import { startPkulawChatMessageVerification } from "@/lib/pkulaw-chat-message-task"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { useChatStore } from "@/stores/chat-store"

describe("pkulaw chat message task", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.getState().reset()
    useBackgroundTaskStore.setState({ tasks: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("writes verification cards to display content while preserving original history", async () => {
    const conversationId = useChatStore.getState().createConversation()
    const source = "根据《中华人民共和国民法典》第二条处理。"
    const transformed = `${source}\n\n\`\`\`pkulaw-verification\n{"status":"consistent"}\n\`\`\``
    const messageId = useChatStore.getState().addMessageToConversation(
      conversationId,
      "assistant",
      source,
      { parts: [{ type: "text", text: source }] },
    )!
    mocks.verify.mockResolvedValue(transformed)

    await expect(startPkulawChatMessageVerification({
      conversationId,
      messageId,
      content: source,
      config: useAppStore.getState().llmConfig,
    })).resolves.toBe(true)

    expect(useChatStore.getState().messages.at(-1)).toMatchObject({
      content: source,
      displayContent: transformed,
      parts: [{ type: "text", text: transformed }],
    })
    expect(useBackgroundTaskStore.getState().tasks[0]).toMatchObject({
      taskType: "pkulaw-chat-message",
      status: "done",
      progress: "法条校验已完成",
    })
    expect(mocks.showToast).toHaveBeenCalledWith("法条校验已完成", "success")
  })

  it("keeps the reply unchanged when no provision citation is found", async () => {
    const conversationId = useChatStore.getState().createConversation()
    const source = "这是一条普通回复。"
    const messageId = useChatStore.getState().addMessageToConversation(
      conversationId,
      "assistant",
      source,
    )!
    mocks.verify.mockResolvedValue(null)

    await expect(startPkulawChatMessageVerification({
      conversationId,
      messageId,
      content: source,
      config: useAppStore.getState().llmConfig,
    })).resolves.toBe(false)

    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ content: source })
    expect(useChatStore.getState().messages.at(-1)?.displayContent).toBeUndefined()
    expect(mocks.showToast).toHaveBeenCalledWith(
      "当前回复中未识别到可校验的法条引用",
      "info",
    )
  })

  it("verifies only the selected reply text and writes the card back at that position", async () => {
    const conversationId = useChatStore.getState().createConversation()
    const selectedText = "根据《中华人民共和国民法典》第二条处理。"
    const source = `前文。\n\n${selectedText}\n\n后文。`
    const transformedSelection = `${selectedText}\n\n\`\`\`pkulaw-verification\n{"status":"consistent"}\n\`\`\``
    const messageId = useChatStore.getState().addMessageToConversation(
      conversationId,
      "assistant",
      source,
      { parts: [{ type: "text", text: source }] },
    )!
    mocks.verify.mockResolvedValue(transformedSelection)

    await expect(startPkulawChatMessageVerification({
      conversationId,
      messageId,
      content: source,
      config: useAppStore.getState().llmConfig,
      selection: { text: selectedText },
    })).resolves.toBe(true)

    expect(mocks.verify).toHaveBeenCalledWith(
      selectedText,
      useAppStore.getState().llmConfig,
      expect.any(AbortSignal),
      expect.any(Function),
    )
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({
      content: source,
      displayContent: `前文。\n\n${transformedSelection}\n\n后文。`,
    })
    expect(useBackgroundTaskStore.getState().tasks[0]).toMatchObject({
      label: "法条校验：聊天选区",
      status: "done",
    })
  })

  it("does not let an earlier cleanup remove a restarted verification task", async () => {
    vi.useFakeTimers()
    const conversationId = useChatStore.getState().createConversation()
    const source = "根据《中华人民共和国民法典》第二条处理。"
    const transformed = `${source}\n\n\`\`\`pkulaw-verification\n{"status":"consistent"}\n\`\`\``
    const messageId = useChatStore.getState().addMessageToConversation(
      conversationId,
      "assistant",
      source,
    )!
    mocks.verify.mockResolvedValueOnce(transformed)

    await startPkulawChatMessageVerification({
      conversationId,
      messageId,
      content: source,
      config: useAppStore.getState().llmConfig,
    })

    let resolveRestarted!: (value: null) => void
    mocks.verify.mockImplementationOnce(() => new Promise<null>((resolve) => {
      resolveRestarted = resolve
    }))
    const restarted = startPkulawChatMessageVerification({
      conversationId,
      messageId,
      content: transformed,
      config: useAppStore.getState().llmConfig,
    })

    await vi.advanceTimersByTimeAsync(5_000)
    expect(useBackgroundTaskStore.getState().tasks[0]).toMatchObject({
      taskType: "pkulaw-chat-message",
      status: "running",
    })

    resolveRestarted(null)
    await expect(restarted).resolves.toBe(false)
  })
})
