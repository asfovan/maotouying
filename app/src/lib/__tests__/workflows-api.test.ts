import { describe, expect, it } from "vitest"
import { normalizeWorkflowConfigsPayload, type WorkflowConfig } from "@/lib/api/workflows"

const contractReviewConfig: WorkflowConfig = {
  key: "contract_review",
  vip_only: true,
  is_free: false,
  triggerable_in_chat: true,
  official: true,
  sort_order: 10,
}

describe("workflows api helpers", () => {
  it("accepts the live backend array payload", () => {
    expect(normalizeWorkflowConfigsPayload([contractReviewConfig])).toEqual([
      contractReviewConfig,
    ])
  })

  it("accepts the envelope payload used by early frontend docs", () => {
    expect(
      normalizeWorkflowConfigsPayload({
        configs: [contractReviewConfig],
      }),
    ).toEqual([contractReviewConfig])
  })
})
