import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  canonicalizePath: vi.fn(),
  listDirectory: vi.fn(),
  runContractReviewTask: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  canonicalizePath: mocks.canonicalizePath,
  listDirectory: mocks.listDirectory,
}))

vi.mock("@/lib/contract-review-task", () => ({
  runContractReviewTask: mocks.runContractReviewTask,
}))

import { runContractReviewTool } from "@/lib/ai-tools/run-contract-review"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

function setContractReviewLease(isVip: boolean) {
  useWorkflowEntitlementStore.setState({
    status: "valid",
    lease: {
      status: "valid",
      kid: "test",
      userId: isVip ? 1 : 2,
      product: "lawyer",
      isVip,
      vipExpiresAt: null,
      enabledWorkflows: ["contract_review"],
      allowedWorkflows: isVip ? ["contract_review"] : [],
      freeWorkflows: [],
      issuedAtMs: Date.now(),
      notBeforeMs: Date.now(),
      expiresAtMs: Date.now() + 60_000,
    },
    error: null,
    refreshError: null,
  })
}

describe("run_contract_review tool", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAnalysisResultStore.getState().reset()
    useAuthStore.setState({
      status: "authenticated",
      user: {
        id: 1,
        email: "vip@example.com",
        username: "vip",
      },
    })
    setContractReviewLease(true)
    mocks.canonicalizePath.mockImplementation(async (path: string) => path)
    mocks.runContractReviewTask.mockResolvedValue({
      taskId: "contract-review-1",
      status: "completed",
      riskList: [
        { clauseRef: "第 1 条", severity: "low", issue: "低风险 1" },
        { clauseRef: "第 2 条", severity: "medium", issue: "中风险 1" },
        { clauseRef: "第 3 条", severity: "high", issue: "高风险 1" },
        { clauseRef: "第 4 条", severity: "high", issue: "高风险 2" },
        { clauseRef: "第 5 条", severity: "medium", issue: "中风险 2" },
        { clauseRef: "第 6 条", severity: "low", issue: "低风险 2" },
      ],
      keyTerms: [{ label: "合同金额", value: "100 万元" }],
      summary: "整体中风险。",
      reviewedAt: 1_775_000_000_000,
      durationMs: 1234,
      sourceFilePath: "/cases/demo/materials/合同.md",
      fileLabel: "materials/合同.md",
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ status: "unauthenticated", user: null })
    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
  })

  it("returns a compact summary and stores the full result", async () => {
    const result = await runContractReviewTool.execute(
      { path: "materials/合同.md", reviewProfile: "strict" },
      {
        casePath: "/cases/demo",
        conversationId: "conv-1",
        messageId: "msg-1",
      },
    )
    const parsed = JSON.parse(result) as {
      resultId: string
      riskCount: { high: number; medium: number; low: number }
      topRisks: Array<{ clauseRef: string; severity: string; issue: string }>
    }

    expect(new TextEncoder().encode(result).length).toBeLessThan(4000)
    expect(parsed.riskCount).toEqual({ high: 2, medium: 2, low: 2 })
    expect(parsed.topRisks).toHaveLength(5)
    expect(parsed.topRisks.slice(0, 2).map((risk) => risk.severity)).toEqual(["high", "high"])
    expect(useAnalysisResultStore.getState().get(parsed.resultId)).toMatchObject({
      conversationId: "conv-1",
      messageId: "msg-1",
      analysisType: "contract_review",
      data: {
        type: "contract_review",
        sourceFilePath: "/cases/demo/materials/合同.md",
      },
    })
  })

  it("returns structured errors for paths outside the case", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/outside/合同.md")

    const result = await runContractReviewTool.execute(
      { path: "/outside/合同.md" },
      { casePath: "/cases/demo" },
    )

    expect(JSON.parse(result)).toMatchObject({
      ok: false,
      error: {
        code: "PATH_OUT_OF_CASE",
        retryable: false,
      },
    })
    expect(mocks.runContractReviewTask).not.toHaveBeenCalled()
  })

  it("throws membership failures so the conversation stops immediately", async () => {
    mocks.runContractReviewTask.mockResolvedValue({
      taskId: "contract-review-membership",
      status: "failed",
      riskList: [],
      keyTerms: [],
      summary: "",
      reviewedAt: Date.now(),
      durationMs: 1,
      sourceFilePath: "/cases/demo/materials/合同.md",
      fileLabel: "materials/合同.md",
      error: {
        code: "MEMBERSHIP_REQUIRED",
        message: "MEMBERSHIP_REQUIRED: 当前账号尚未开通猫头鹰会员。",
      },
    })

    await expect(runContractReviewTool.execute(
      { path: "materials/合同.md" },
      { casePath: "/cases/demo" },
    )).rejects.toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
      title: "需要猫头鹰会员",
    })
  })

  it("allows an enabled workflow for non-members and defers LLM access to the kernel", async () => {
    useAuthStore.setState({
      status: "authenticated",
      user: {
        id: 2,
        email: "nonvip@example.com",
        username: "nonvip",
      },
    })
    setContractReviewLease(false)

    const result = await runContractReviewTool.execute(
      { path: "materials/合同.md" },
      { casePath: "/cases/demo" },
    )

    expect(JSON.parse(result)).toMatchObject({
      taskId: "contract-review-1",
      summary: "整体中风险。",
    })
    expect(mocks.canonicalizePath).toHaveBeenCalled()
    expect(mocks.runContractReviewTask).toHaveBeenCalledOnce()
  })
})
