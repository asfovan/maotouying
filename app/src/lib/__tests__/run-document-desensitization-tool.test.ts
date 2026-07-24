import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  assertWithinCase: vi.fn(),
  getWorkflowActionDecision: vi.fn(),
  runDocumentDesensitizationTask: vi.fn(),
}))

vi.mock("@/lib/ai-tools/shared/case-paths", () => ({
  assertWithinCase: mocks.assertWithinCase,
}))

vi.mock("@/lib/workflow-authorization", () => ({
  getWorkflowActionDecision: mocks.getWorkflowActionDecision,
}))

vi.mock("@/lib/document-desensitization-task", () => ({
  runDocumentDesensitizationTask: mocks.runDocumentDesensitizationTask,
}))

import { runDocumentDesensitizationTool } from "@/lib/ai-tools/run-document-desensitization"
import { useAuthStore } from "@/stores/auth-store"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"

describe("run_document_desensitization tool", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({
      status: "authenticated",
      user: {
        id: 42,
        email: "lawyer@example.com",
        username: "lawyer",
      },
    })
    mocks.getWorkflowActionDecision.mockReturnValue({ allowed: true })
    mocks.assertWithinCase.mockResolvedValue("/cases/demo/materials/合同.pdf")
    mocks.runDocumentDesensitizationTask.mockResolvedValue({
      taskId: "task-1",
      status: "completed",
      outputPath: "/cases/demo/drafts/脱敏-合同.md",
      historyRecordId: "history-1",
      bytesWritten: 10,
      replacementCount: 1,
      fields: [{ fieldId: "电话号码", matched: 1 }],
      reviewNotes: [],
      durationMs: 100,
      summary: "已完成脱敏。",
    })
  })

  it("loads the current account config and passes a frozen full snapshot to the task", async () => {
    const ensureGlobalConfig = vi.fn().mockResolvedValue({
      selectedFieldIds: ["phone_number"],
      fieldOverrides: {
        phone_number: {
          title: "联系电话",
          description: "替换电话号码",
        },
      },
      customFields: [{
        id: "project-name",
        title: "项目名称",
        description: "替换项目名称",
        enabled: true,
      }],
    })
    useDocumentDesensitizationStore.setState({ ensureGlobalConfig })

    const result = await runDocumentDesensitizationTool.execute(
      { path: "materials/合同.pdf" },
      { casePath: "/cases/demo" },
    )

    expect(ensureGlobalConfig).toHaveBeenCalledWith(42)
    expect(mocks.runDocumentDesensitizationTask).toHaveBeenCalledWith(
      {
        path: "/cases/demo/materials/合同.pdf",
        outputMode: "new_draft",
        configOverride: {
          selectedFieldIds: ["phone_number"],
          fieldOverrides: {
            phone_number: {
              title: "联系电话",
              description: "替换电话号码",
            },
          },
          customFields: [{
            id: "project-name",
            title: "项目名称",
            description: "替换项目名称",
            enabled: true,
          }],
        },
      },
      expect.objectContaining({ casePath: "/cases/demo" }),
    )
    expect(JSON.parse(result)).toMatchObject({
      taskId: "task-1",
      historyRecordId: "history-1",
    })
  })
})
