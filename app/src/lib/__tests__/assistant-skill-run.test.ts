import { beforeEach, describe, expect, it, vi } from "vitest"
import type { RenderedSkillExecution } from "@/lib/skill-runner"

const mocks = vi.hoisted(() => ({
  appState: {
    currentCase: { path: "E:/cases/demo" } as { path: string } | null,
    openWorkspaceView: vi.fn(() => true),
    setSelectedFile: vi.fn(),
  },
  chatState: {
    persistenceCasePath: "E:/cases/demo" as string | null,
    persistenceReady: true,
    isStreaming: false,
    createConversation: vi.fn(() => "conversation-1"),
    renameConversation: vi.fn(),
  },
  showToast: vi.fn(),
  showErrorToast: vi.fn(),
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => mocks.appState,
  },
}))

vi.mock("@/stores/chat-store", () => ({
  useChatStore: {
    getState: () => mocks.chatState,
  },
}))

vi.mock("@/stores/toast-store", () => ({
  showToast: mocks.showToast,
  showErrorToast: mocks.showErrorToast,
}))

import {
  decideAssistantSkillRun,
  startAssistantSkillInMainWorkspace,
} from "@/lib/assistant-skill-run"

const BASE_STATE = {
  requestCasePath: "E:/cases/demo",
  currentCasePath: "E:/cases/demo",
  persistenceCasePath: "E:/cases/demo",
  persistenceReady: true,
  isStreaming: false,
}

const EXECUTION: RenderedSkillExecution = {
  userMessage: "请审查这份合同",
  displayContent: "已应用技能：合同审查",
  conversationTitle: "合同审查",
  mentionedFiles: [
    {
      title: "合同.docx",
      path: "E:/cases/demo/合同.docx",
      kind: "file",
    },
  ],
  skillMeta: {
    skillId: "contract-review",
    skillName: "合同审查",
    defaultFilename: "合同审查报告.md",
    defaultTarget: "drafts",
  },
  systemAddon: "请按合同审查规范输出。",
}

describe("assistant skill run gate", () => {
  beforeEach(() => {
    mocks.appState.currentCase = { path: "E:/cases/demo" }
    mocks.appState.openWorkspaceView.mockReset().mockReturnValue(true)
    mocks.appState.setSelectedFile.mockReset()
    mocks.chatState.persistenceCasePath = "E:/cases/demo"
    mocks.chatState.persistenceReady = true
    mocks.chatState.isStreaming = false
    mocks.chatState.createConversation.mockReset().mockReturnValue("conversation-1")
    mocks.chatState.renameConversation.mockReset()
    mocks.showToast.mockReset()
    mocks.showErrorToast.mockReset()
  })

  it("rejects a request for a different case", () => {
    expect(decideAssistantSkillRun({
      ...BASE_STATE,
      requestCasePath: "E:/cases/other",
    })).toMatchObject({ action: "reject", message: expect.stringContaining("案件不一致") })
  })

  it("rejects until chat persistence is ready for the active case", () => {
    expect(decideAssistantSkillRun({
      ...BASE_STATE,
      persistenceReady: false,
    })).toMatchObject({ action: "reject", message: expect.stringContaining("尚未加载完成") })

    expect(decideAssistantSkillRun({
      ...BASE_STATE,
      persistenceCasePath: "E:/cases/other",
    })).toMatchObject({ action: "reject", message: expect.stringContaining("尚未加载完成") })
  })

  it("rejects new work while a reply is streaming", () => {
    expect(decideAssistantSkillRun({
      ...BASE_STATE,
      isStreaming: true,
    })).toMatchObject({ action: "reject", message: expect.stringContaining("手动停止") })
  })

  it("accepts one idle request for the active case", () => {
    expect(decideAssistantSkillRun(BASE_STATE)).toEqual({ action: "execute" })
  })

  it("opens the assistant tab, creates a conversation, and sends the skill", () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined)

    expect(startAssistantSkillInMainWorkspace({
      requestCasePath: "E:/cases/demo",
      execution: EXECUTION,
      sendMessage,
    })).toBe(true)

    expect(mocks.appState.openWorkspaceView).toHaveBeenCalledWith("assistant")
    expect(mocks.chatState.createConversation).toHaveBeenCalledTimes(1)
    expect(mocks.chatState.renameConversation).toHaveBeenCalledWith(
      "conversation-1",
      "合同审查",
    )
    expect(mocks.appState.setSelectedFile).toHaveBeenCalledWith("E:/cases/demo/合同.docx")
    expect(sendMessage).toHaveBeenCalledWith("请审查这份合同", {
      displayContent: "已应用技能：合同审查",
      mentionedFiles: EXECUTION.mentionedFiles,
      skillMeta: EXECUTION.skillMeta,
      systemAddon: "请按合同审查规范输出。",
    })
  })

  it("does not create or send work when the assistant tab cannot be opened", () => {
    mocks.appState.openWorkspaceView.mockReturnValue(false)
    const sendMessage = vi.fn().mockResolvedValue(undefined)

    expect(startAssistantSkillInMainWorkspace({
      requestCasePath: "E:/cases/demo",
      execution: EXECUTION,
      sendMessage,
    })).toBe(false)

    expect(mocks.chatState.createConversation).not.toHaveBeenCalled()
    expect(sendMessage).not.toHaveBeenCalled()
  })
})
