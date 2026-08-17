import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  BUILTIN_WORKFLOW_CONFIGS,
  mergeWorkflowConfigs,
  warmWorkflowConfigs,
  WORKFLOW_CATALOG_REVALIDATE_MS,
} from "@/hooks/use-workflow-configs"

const mocks = vi.hoisted(() => ({
  getWorkflowConfigs: vi.fn(),
  storeValues: new Map<string, unknown>(),
}))

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async (key: string) => mocks.storeValues.get(key),
    set: async (key: string, value: unknown) => void mocks.storeValues.set(key, value),
    delete: async (key: string) => void mocks.storeValues.delete(key),
  }),
}))

vi.mock("@/lib/api/workflows", () => ({
  getWorkflowConfigs: () => mocks.getWorkflowConfigs(),
}))

describe("workflow catalog merge", () => {
  it("always keeps the four built-in workflows and applies remote metadata", () => {
    const merged = mergeWorkflowConfigs([{
      key: "timeline",
      triggerable_in_chat: false,
      official: true,
      sort_order: 5,
      enabled: true,
    }])

    expect(merged).toHaveLength(4)
    expect(merged.find((item) => item.key === "timeline")).toMatchObject({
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
      triggerable_in_chat: true,
      official: false,
      sort_order: 0,
      enabled: true,
    }])
    expect(merged.some((item) => item.key === "untrusted_local_unlock")).toBe(false)
  })

  it("treats known workflows omitted by an old backend as disabled", () => {
    const merged = mergeWorkflowConfigs([{
      key: "timeline",
      triggerable_in_chat: true,
      official: true,
      sort_order: 30,
      enabled: true,
    }], true)

    expect(merged.find((item) => item.key === "timeline")?.enabled).toBe(true)
    expect(merged.find((item) => item.key === "contract_review")?.enabled).toBe(false)
  })
})

describe("workflow catalog revalidation", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.storeValues.clear()
    mocks.getWorkflowConfigs.mockReset()
    mocks.getWorkflowConfigs.mockResolvedValue([{
      key: "timeline",
      triggerable_in_chat: true,
      official: true,
      sort_order: 30,
      enabled: true,
    }])
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // 目录同时是运营下线开关，取到一次之后不能一直吃本地快照，
  // 否则会话中途下线要等应用重启才生效。
  it("reuses a fresh remote catalog but refetches once it goes stale", async () => {
    await warmWorkflowConfigs()
    expect(mocks.getWorkflowConfigs).toHaveBeenCalledOnce()

    await warmWorkflowConfigs()
    expect(mocks.getWorkflowConfigs).toHaveBeenCalledOnce()

    vi.setSystemTime(Date.now() + WORKFLOW_CATALOG_REVALIDATE_MS + 1)
    await warmWorkflowConfigs()
    expect(mocks.getWorkflowConfigs).toHaveBeenCalledTimes(2)
  })
})
