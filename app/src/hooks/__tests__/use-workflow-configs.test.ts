import { describe, expect, it } from "vitest"
import {
  BUILTIN_WORKFLOW_CONFIGS,
  mergeWorkflowConfigs,
} from "@/hooks/use-workflow-configs"

describe("workflow catalog merge", () => {
  it("always keeps the four built-in workflows and applies remote metadata", () => {
    const merged = mergeWorkflowConfigs([{
      key: "timeline",
      vip_only: false,
      is_free: true,
      triggerable_in_chat: false,
      official: true,
      sort_order: 5,
      enabled: true,
    }])

    expect(merged).toHaveLength(4)
    expect(merged.find((item) => item.key === "timeline")).toMatchObject({
      vip_only: false,
      is_free: true,
      sort_order: 5,
    })
    expect(BUILTIN_WORKFLOW_CONFIGS.find(
      (item) => item.key === "document_desensitization",
    )?.triggerable_in_chat).toBe(true)
    expect(new Set(merged.map((item) => item.key))).toEqual(
      new Set(BUILTIN_WORKFLOW_CONFIGS.map((item) => item.key)),
    )
  })

  it("ignores unknown remote workflow keys", () => {
    const merged = mergeWorkflowConfigs([{
      key: "untrusted_local_unlock",
      vip_only: false,
      is_free: true,
      triggerable_in_chat: true,
      official: false,
      sort_order: 0,
    }])
    expect(merged.some((item) => item.key === "untrusted_local_unlock")).toBe(false)
  })
})
