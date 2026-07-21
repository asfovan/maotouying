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
  getCurrentWindow: vi.fn(),
}))

vi.mock("@/stores/toast-store", () => ({
  showErrorToast: mocks.showErrorToast,
  showToast: mocks.showToast,
}))

import {
  applyAssistantWindowContextState,
  openAssistantWindow,
  runSkillInAssistantWindow,
  setupMainAssistantWindowBridge,
} from "@/lib/assistant-window"
import { useAppStore } from "@/stores/app-store"

describe("assistant window lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listeners.clear()
    mocks.getByLabel.mockReset()
    mocks.getByLabel.mockResolvedValue(null)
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
    })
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
    expect(mocks.emitTo).toHaveBeenCalledWith(
      "assistant",
      "assistant-window:context",
      {
        currentCase: expect.objectContaining({ path: "E:/cases/demo" }),
        chatMentionMultiSelect: true,
        pendingChatMentions: [
          expect.objectContaining({ path: "E:/cases/demo/materials/合同.pdf" }),
        ],
      },
    )
  })

  it("reports window failures without leaving an unhandled rejection", async () => {
    const failure = new Error("window create failed")
    mocks.getByLabel.mockRejectedValue(failure)

    await expect(openAssistantWindow()).resolves.toBe(false)
    expect(mocks.showErrorToast).toHaveBeenCalledWith(failure, {
      operation: "打开 AI 助手",
    })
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
