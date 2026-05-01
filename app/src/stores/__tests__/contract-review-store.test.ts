import { beforeEach, describe, expect, it } from "vitest"
import type { ContractReviewHistoryRecord } from "@/lib/contract-review-history"
import { DEFAULT_CONTRACT_REVIEW_CONFIG } from "@/lib/contract-review-prompts"
import { useContractReviewStore } from "@/stores/contract-review-store"

describe("contract-review-store", () => {
  beforeEach(() => {
    useContractReviewStore.setState({
      phase: "idle",
      reviewFilePath: null,
      config: DEFAULT_CONTRACT_REVIEW_CONFIG,
      result: null,
      reviewedAt: null,
      error: null,
      progressMessage: "",
      sourceText: "",
      abortController: null,
    })
  })

  it("loads a completed review from history and clears transient state", () => {
    const record: ContractReviewHistoryRecord = {
      id: "review-1",
      contractFilePath: "/cases/demo/materials/contract.pdf",
      contractFileName: "materials/contract.pdf",
      contractType: "service" as const,
      perspective: "party-a" as const,
      reviewedAt: "2024-01-01T08:00:00.000Z",
      overallAssessment: "high_risk" as const,
      riskCount: 1,
      config: {
        contractType: "service" as const,
        perspective: "party-a" as const,
        focusAreas: ["breach"],
      },
      result: {
        elements: {
          party_a: "甲方",
          party_b: "乙方",
          contract_type: "服务合同",
          subject: "代理服务",
          amount: "50000",
          start_date: null,
          end_date: null,
          jurisdiction: null,
          key_obligations: ["按约履行"],
        },
        risks: [
          {
            severity: "high" as const,
            category: "付款条款",
            clause_reference: "第 5 条",
            description: "付款节点不明确",
            suggestion: "补充付款时间和条件",
          },
        ],
        summary: {
          overall_assessment: "high_risk" as const,
          summary: "存在高风险付款条款。",
          top_priorities: ["明确付款节点"],
        },
      },
    }

    useContractReviewStore.setState({
      error: "旧错误",
      progressMessage: "旧进度",
      sourceText: "旧正文",
      abortController: new AbortController(),
    })

    useContractReviewStore.getState().loadFromHistory(record)

    expect(useContractReviewStore.getState()).toMatchObject({
      reviewFilePath: "/cases/demo/materials/contract.pdf",
      phase: "done",
      config: record.config,
      result: record.result,
      error: null,
      progressMessage: "",
      sourceText: "",
      abortController: null,
    })
    expect(useContractReviewStore.getState().reviewedAt?.toISOString()).toBe(record.reviewedAt)
  })
})
