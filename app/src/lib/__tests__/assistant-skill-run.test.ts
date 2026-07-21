import { describe, expect, it } from "vitest"
import { decideAssistantSkillRun } from "@/lib/assistant-skill-run"

const BASE_STATE = {
  requestCasePath: "E:/cases/demo",
  currentCasePath: "E:/cases/demo",
  loading: false,
  hasPendingRequest: false,
  loadError: null,
  isStreaming: false,
}

describe("assistant skill run gate", () => {
  it("rejects a request for a different case", () => {
    expect(decideAssistantSkillRun({
      ...BASE_STATE,
      requestCasePath: "E:/cases/other",
    })).toMatchObject({ action: "reject", message: expect.stringContaining("案件不一致") })
  })

  it("buffers exactly one request while the assistant is loading", () => {
    expect(decideAssistantSkillRun({
      ...BASE_STATE,
      loading: true,
    })).toEqual({ action: "buffer" })

    expect(decideAssistantSkillRun({
      ...BASE_STATE,
      loading: true,
      hasPendingRequest: true,
    })).toMatchObject({ action: "reject", message: expect.stringContaining("已有一个") })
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
})
