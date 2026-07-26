import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  emitTo: vi.fn(async () => {}),
  getByLabel: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  listen: vi.fn(async (
    eventName: string,
    handler: (event: { payload: unknown }) => void,
  ) => {
    mocks.listeners.set(eventName, handler)
    return vi.fn()
  }),
  showErrorToast: vi.fn(),
  showToast: vi.fn(),
  flushWorkspacePersistence: vi.fn(async () => {}),
  currentWindow: {
    isMinimized: vi.fn(async () => false),
    unminimize: vi.fn(async () => {}),
    show: vi.fn(async () => {}),
    setFocus: vi.fn(async () => {}),
    hide: vi.fn(async () => {}),
  },
}))

vi.mock("@tauri-apps/api/event", () => ({
  emitTo: mocks.emitTo,
  listen: mocks.listen,
}))

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: {
    getByLabel: mocks.getByLabel,
  },
}))

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => mocks.currentWindow,
}))

vi.mock("@/stores/toast-store", () => ({
  showErrorToast: mocks.showErrorToast,
  showToast: mocks.showToast,
}))

vi.mock("@/lib/workspace-persistence-queue", () => ({
  flushWorkspacePersistence: mocks.flushWorkspacePersistence,
}))

import {
  dockAssistantWindowToMain,
  applyAssistantWindowContextState,
  openAssistantWindow,
  restoreAssistantWindowFromMain,
  runSkillInAssistantWindow,
  setupMainAssistantWindowBridge,
} from "@/lib/assistant-window"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"

describe("assistant window lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listeners.clear()
    mocks.getByLabel.mockReset()
    mocks.getByLabel.mockResolvedValue(null)
    useChatStore.getState().reset()
    useAppStore.setState({
      currentCase: {
        name: "合同纠纷",
        path: "E:/cases/demo",
        createdAt: "2026-07-20T00:00:00.000Z",
      },
      pendingChatMentions: [
        {
          title: "合同.pdf",
          path: "E:/cases/demo/materials/合同.pdf",
          kind: "file",
        },
      ],
      chatMentionMultiSelect: true,
      assistantWindowFloating: false,
    })
    useAppStore.getState().resetWorkspaceSession("E:/cases/demo")
    useChatStore.getState().hydrateCaseHistory("E:/cases/demo", [], [])
  })

  it("restores and focuses the existing singleton before syncing context", async () => {
    const existingWindow = {
      isMinimized: vi.fn(async () => true),
      unminimize: vi.fn(async () => {}),
      show: vi.fn(async () => {}),
      setFocus: vi.fn(async () => {}),
    }
    mocks.getByLabel.mockResolvedValue(existingWindow)

    await expect(openAssistantWindow()).resolves.toBe(true)

    expect(existingWindow.unminimize).toHaveBeenCalledOnce()
    expect(existingWindow.show).toHaveBeenCalledOnce()
    expect(existingWindow.setFocus).toHaveBeenCalledOnce()
    expect(useAppStore.getState().assistantWindowFloating).toBe(true)
    expect(mocks.emitTo).toHaveBeenCalledWith(
      "assistant",
      "assistant-window:context",
      expect.objectContaining({
        currentCase: expect.objectContaining({ path: "E:/cases/demo" }),
        chatMentionMultiSelect: true,
        pendingChatMentions: [
          expect.objectContaining({ path: "E:/cases/demo/materials/合同.pdf" }),
        ],
        chatSnapshot: expect.objectContaining({ casePath: "E:/cases/demo" }),
      }),
    )
  })

  it("docks a completed conversation into the main window", async () => {
    const chatState = useChatStore.getState()
    const conversationId = chatState.createConversation()
    chatState.addMessageToConversation(conversationId, "user", "请总结合同")

    await expect(dockAssistantWindowToMain()).resolves.toBe(true)

    expect(mocks.emitTo).toHaveBeenCalledWith(
      "main",
      "assistant-window:dock-to-main",
      expect.objectContaining({
        casePath: "E:/cases/demo",
        activeConversationId: conversationId,
        conversations: [expect.objectContaining({ id: conversationId })],
        messages: [expect.objectContaining({ content: "请总结合同" })],
      }),
    )
    expect(mocks.currentWindow.hide).toHaveBeenCalledOnce()
    expect(mocks.flushWorkspacePersistence).toHaveBeenCalledOnce()
    expect(mocks.flushWorkspacePersistence.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.emitTo.mock.invocationCallOrder[0]!)
  })

  it("refuses to dock an unbound chat snapshot", async () => {
    useChatStore.getState().reset()

    await expect(dockAssistantWindowToMain()).resolves.toBe(false)

    expect(mocks.emitTo).not.toHaveBeenCalledWith(
      "main",
      "assistant-window:dock-to-main",
      expect.anything(),
    )
    expect(mocks.showToast).toHaveBeenCalledWith(
      "当前案件的聊天历史尚未加载完成，请稍后重试。",
      "warning",
    )
  })

  it("keeps the assistant window open while a reply is streaming", async () => {
    useChatStore.getState().setStreaming(true, "conversation-1")

    await expect(dockAssistantWindowToMain()).resolves.toBe(false)

    expect(mocks.emitTo).not.toHaveBeenCalledWith(
      "main",
      "assistant-window:dock-to-main",
      expect.anything(),
    )
    expect(mocks.currentWindow.hide).not.toHaveBeenCalled()
    expect(mocks.showToast).toHaveBeenCalledWith(
      "请等待当前回复完成后再缩小助手窗口。",
      "warning",
    )
  })

  it("keeps the docked tab active while a reply is streaming", async () => {
    useChatStore.getState().setStreaming(true, "conversation-1")

    await expect(restoreAssistantWindowFromMain()).resolves.toBe(false)

    expect(mocks.getByLabel).not.toHaveBeenCalled()
    expect(mocks.showToast).toHaveBeenCalledWith(
      "请等待当前回复完成后再还原独立助手窗口。",
      "warning",
    )
    expect(mocks.flushWorkspacePersistence).not.toHaveBeenCalled()
  })

  it("flushes the docked layout before restoring the floating window", async () => {
    const existingWindow = {
      isMinimized: vi.fn(async () => false),
      unminimize: vi.fn(async () => {}),
      show: vi.fn(async () => {}),
      setFocus: vi.fn(async () => {}),
    }
    mocks.getByLabel.mockResolvedValue(existingWindow)

    await expect(restoreAssistantWindowFromMain()).resolves.toBe(true)

    expect(mocks.flushWorkspacePersistence).toHaveBeenCalledOnce()
    expect(existingWindow.show).toHaveBeenCalledOnce()
  })

  it("reports window failures without leaving an unhandled rejection", async () => {
    const failure = new Error("window create failed")
    mocks.getByLabel.mockRejectedValue(failure)

    await expect(openAssistantWindow()).resolves.toBe(false)
    expect(mocks.showErrorToast).toHaveBeenCalledWith(failure, {
      operation: "打开 AI 助手",
    })
  })

  it("focuses an existing floating window without overwriting its chat", async () => {
    const existingWindow = {
      isMinimized: vi.fn(async () => false),
      unminimize: vi.fn(async () => {}),
      show: vi.fn(async () => {}),
      setFocus: vi.fn(async () => {}),
    }
    mocks.getByLabel.mockResolvedValue(existingWindow)
    useAppStore.getState().setAssistantWindowFloating(true)

    await expect(openAssistantWindow()).resolves.toBe(true)

    expect(existingWindow.setFocus).toHaveBeenCalledOnce()
    expect(mocks.emitTo).not.toHaveBeenCalledWith(
      "assistant",
      "assistant-window:context",
      expect.anything(),
    )
  })

  it("syncs multi-reference state from the assistant back to the main window", async () => {
    const stop = await setupMainAssistantWindowBridge()
    const listener = mocks.listeners.get("assistant-window:mention-state")

    expect(listener).toBeDefined()
    listener?.({
      payload: {
        chatMentionMultiSelect: true,
        pendingChatMentions: [
          {
            title: "合同.pdf",
            path: "E:/cases/demo/materials/合同.pdf",
            kind: "file",
          },
          {
            title: "付款记录.xlsx",
            path: "E:/cases/demo/materials/付款记录.xlsx",
            kind: "file",
          },
        ],
      },
    })

    expect(useAppStore.getState()).toMatchObject({
      chatMentionMultiSelect: true,
      pendingChatMentions: [
        expect.objectContaining({ path: "E:/cases/demo/materials/合同.pdf" }),
        expect.objectContaining({ path: "E:/cases/demo/materials/付款记录.xlsx" }),
      ],
    })

    stop()
  })

  it("activates the pinned assistant tab and restores chat when docking", async () => {
    useAppStore.getState().openWorkspaceView("overview")
    const stop = await setupMainAssistantWindowBridge()
    const listener = mocks.listeners.get("assistant-window:dock-to-main")
    const conversation = {
      id: "conversation-1",
      title: "合同总结",
      createdAt: 1,
      updatedAt: 2,
    }

    listener?.({
      payload: {
        casePath: "e:/cases/demo",
        conversations: [conversation],
        messages: [{
          id: "1",
          role: "assistant",
          content: "合同总结内容",
          timestamp: 2,
          conversationId: conversation.id,
        }],
        activeConversationId: conversation.id,
      },
    })

    expect(useAppStore.getState().activeWorkspaceTabId).toBe("view:assistant")
    expect(useAppStore.getState().assistantWindowFloating).toBe(false)
    expect(useChatStore.getState()).toMatchObject({
      activeConversationId: conversation.id,
      conversations: [conversation],
      messages: [expect.objectContaining({ content: "合同总结内容" })],
    })
    await vi.waitFor(() => {
      expect(mocks.currentWindow.show).toHaveBeenCalled()
      expect(mocks.currentWindow.setFocus).toHaveBeenCalled()
    })

    stop()
  })

  it("keeps a pending reference when the assistant receives its first case context", () => {
    useAppStore.setState({
      currentCase: null,
      pendingChatMentions: [],
      chatMentionMultiSelect: false,
    })

    const result = applyAssistantWindowContextState({
      currentCase: {
        name: "合同纠纷",
        path: "E:/cases/demo",
        createdAt: "2026-07-20T00:00:00.000Z",
      },
      chatMentionMultiSelect: false,
      pendingChatMentions: [
        {
          title: "合同.pdf",
          path: "E:/cases/demo/materials/合同.pdf",
          kind: "file",
        },
      ],
    })

    expect(result.caseChanged).toBe(true)
    expect(useAppStore.getState()).toMatchObject({
      currentCase: expect.objectContaining({ path: "E:/cases/demo" }),
      chatMentionMultiSelect: false,
      pendingChatMentions: [
        expect.objectContaining({ path: "E:/cases/demo/materials/合同.pdf" }),
      ],
    })
  })

  it("normalizes assistant context to one reference in single-select mode", () => {
    applyAssistantWindowContextState({
      currentCase: {
        name: "合同纠纷",
        path: "E:/cases/demo",
        createdAt: "2026-07-20T00:00:00.000Z",
      },
      chatMentionMultiSelect: false,
      pendingChatMentions: [
        {
          title: "合同.pdf",
          path: "E:/cases/demo/materials/合同.pdf",
          kind: "file",
        },
        {
          title: "付款记录.xlsx",
          path: "E:/cases/demo/materials/付款记录.xlsx",
          kind: "file",
        },
      ],
    })

    expect(useAppStore.getState().pendingChatMentions).toEqual([
      expect.objectContaining({ path: "E:/cases/demo/materials/付款记录.xlsx" }),
    ])
  })

  it("queues the first skill request until the assistant listener reports ready", async () => {
    const existingWindow = {
      isMinimized: vi.fn(async () => false),
      unminimize: vi.fn(async () => {}),
      show: vi.fn(async () => {}),
      setFocus: vi.fn(async () => {}),
    }
    mocks.getByLabel.mockResolvedValue(existingWindow)
    const stop = await setupMainAssistantWindowBridge()

    await expect(runSkillInAssistantWindow({
      requestId: "skill-1",
      casePath: "E:/cases/demo",
      execution: {
        userMessage: "请总结合同。",
        displayContent: "已应用技能：合同总结",
        conversationTitle: "合同总结",
        mentionedFiles: [],
        systemAddon: "仅总结材料。",
        skillMeta: {
          skillId: "user-summary",
          skillName: "合同总结",
          systemAddon: "仅总结材料。",
          defaultFilename: "result",
          defaultTarget: "notes",
        },
      },
    })).resolves.toBe(true)

    expect(mocks.emitTo).not.toHaveBeenCalledWith(
      "assistant",
      "assistant-window:run-skill",
      expect.anything(),
    )

    mocks.listeners.get("assistant-window:ready")?.({ payload: undefined })

    await vi.waitFor(() => {
      expect(mocks.emitTo).toHaveBeenCalledWith(
        "assistant",
        "assistant-window:run-skill",
        expect.objectContaining({
          requestId: "skill-1",
          casePath: "e:/cases/demo",
        }),
      )
    })

    stop()
  })
})
