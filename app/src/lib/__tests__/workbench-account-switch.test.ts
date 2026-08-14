import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  stopAuthenticationRuntime: vi.fn(),
  invalidateWorkflowRunPermits: vi.fn(),
  clearMatching: vi.fn(),
  resetChat: vi.fn(),
  clearDesensitization: vi.fn(),
  resetEvidenceBook: vi.fn(),
  resetOcrCache: vi.fn(),
  initializeTimeline: vi.fn(),
  setLlmConfig: vi.fn(),
  setCurrentCase: vi.fn(),
  setFileTree: vi.fn(),
  setSelectedFile: vi.fn(),
  setFileContent: vi.fn(),
  resetWorkspaceSession: vi.fn(),
  setSearchQuery: vi.fn(),
  setContractReviewFile: vi.fn(),
  setDocumentDesensitizationFile: vi.fn(),
}))

const defaultLlmConfig = vi.hoisted(() => ({
  apiKeys: { openai: "", anthropic: "", glm: "", minimax: "", deepseek: "" },
  baiduOcr: { apiKey: "", secretKey: "", mode: "accurate_basic" as const },
}))

vi.mock("@/lib/auth-runtime", () => ({
  stopAuthenticationRuntime: mocks.stopAuthenticationRuntime,
}))
vi.mock("@/lib/workflow-run-permit-registry", () => ({
  invalidateWorkflowRunPermits: mocks.invalidateWorkflowRunPermits,
}))
vi.mock("@/stores/editor-session-store", () => ({
  useEditorSessionStore: { getState: () => ({ clearMatching: mocks.clearMatching }) },
}))
vi.mock("@/stores/chat-store", () => ({
  useChatStore: { getState: () => ({ reset: mocks.resetChat }) },
}))
vi.mock("@/stores/document-desensitization-store", () => ({
  useDocumentDesensitizationStore: { getState: () => ({ clearForAccountChange: mocks.clearDesensitization }) },
}))
vi.mock("@/stores/evidence-book-store", () => ({
  useEvidenceBookStore: { getState: () => ({ resetForNewCase: mocks.resetEvidenceBook }) },
}))
vi.mock("@/stores/ocr-cache-store", () => ({
  useOcrCacheStore: { getState: () => ({ reset: mocks.resetOcrCache }) },
}))
vi.mock("@/stores/timeline-generation-store", () => ({
  useTimelineGenerationStore: { getState: () => ({ initializeForCase: mocks.initializeTimeline }) },
}))
vi.mock("@/stores/app-store", () => ({
  DEFAULT_LLM_CONFIG: defaultLlmConfig,
  useAppStore: {
    getState: () => ({
      setLlmConfig: mocks.setLlmConfig,
      setCurrentCase: mocks.setCurrentCase,
      setFileTree: mocks.setFileTree,
      setSelectedFile: mocks.setSelectedFile,
      setFileContent: mocks.setFileContent,
      resetWorkspaceSession: mocks.resetWorkspaceSession,
      setSearchQuery: mocks.setSearchQuery,
      setContractReviewFile: mocks.setContractReviewFile,
      setDocumentDesensitizationFile: mocks.setDocumentDesensitizationFile,
    }),
  },
}))

import { discardWorkbenchForAccountSwitch } from "@/lib/workbench-account-switch"

describe("discardWorkbenchForAccountSwitch", () => {
  beforeEach(() => vi.clearAllMocks())

  it("clears only the in-memory per-user LLM and OCR credential state", () => {
    discardWorkbenchForAccountSwitch()

    expect(mocks.setLlmConfig).toHaveBeenCalledWith({
      ...defaultLlmConfig,
      apiKeys: { ...defaultLlmConfig.apiKeys },
      baiduOcr: { ...defaultLlmConfig.baiduOcr },
    })
    expect(mocks.setLlmConfig.mock.calls[0]?.[0]).toMatchObject({
      apiKeys: { glm: "" },
      baiduOcr: { apiKey: "", secretKey: "" },
    })
  })
})
