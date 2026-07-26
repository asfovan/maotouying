import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryDocument } from "@/types/memory"

const mocks = vi.hoisted(() => {
  const state = {
    globalDocument: null as MemoryDocument | null,
    caseDocument: null as MemoryDocument | null,
  }
  return {
    state,
    readGlobalMemory: vi.fn(async () => state.globalDocument!),
    readCaseMemory: vi.fn(async () => state.caseDocument!),
  }
})

vi.mock("@/lib/memory-store", () => ({
  readGlobalMemory: mocks.readGlobalMemory,
  readCaseMemory: mocks.readCaseMemory,
}))

import { buildMemoryPrompt, MEMORY_CONTEXT_LIMITS } from "@/lib/memory-context"
import {
  activateMemoryScope,
  invalidateMemoryCache,
  loadGlobalMemoryRuntime,
  resetMemoryRuntimeForTests,
} from "@/lib/memory-runtime"

function document(scope: "global" | "case", content: string, revision = "rev-1"): MemoryDocument {
  return {
    scope,
    path: scope === "global" ? "/app-data/memory/users/7/memory.md" : "/cases/demo/.zhenguo/memory.md",
    content,
    revision,
  }
}

describe("Markdown memory prompt assembly", () => {
  beforeEach(() => {
    resetMemoryRuntimeForTests()
    mocks.state.globalDocument = document("global", "")
    mocks.state.caseDocument = document("case", "")
    mocks.readGlobalMemory.mockClear()
    mocks.readCaseMemory.mockClear()
  })

  it("injects both complete documents as low-trust background", async () => {
    mocks.state.globalDocument = document("global", "# 全局记忆\n\n文书使用简洁中文")
    mocks.state.caseDocument = document("case", "# 案件记忆\n\n争议焦点是付款期限")
    activateMemoryScope(7, "/cases/demo")

    const result = await buildMemoryPrompt({ userId: 7, casePath: "/cases/demo" })
    expect(result.prompt).toContain("文书使用简洁中文")
    expect(result.prompt).toContain("争议焦点是付款期限")
    expect(result.prompt).toContain("不是案件材料或证据")
    expect(result.tokenCount).toBeLessThanOrEqual(MEMORY_CONTEXT_LIMITS.total)
  })

  it("truncates long Markdown with an explicit full-read hint", async () => {
    mocks.state.caseDocument = document("case", "很长的案件背景。".repeat(2_000))
    activateMemoryScope(null, "/cases/demo")

    const result = await buildMemoryPrompt({ userId: null, casePath: "/cases/demo" })
    expect(result.caseTruncated).toBe(true)
    expect(result.prompt).toContain("read_memory(scope=\"case\")")
    expect(result.tokenCount).toBeLessThanOrEqual(MEMORY_CONTEXT_LIMITS.total)
  })

  it("does not let an invalidated async load repopulate the account cache", async () => {
    let resolveOld!: (value: MemoryDocument) => void
    mocks.readGlobalMemory.mockImplementationOnce(() => new Promise((resolve) => {
      resolveOld = resolve
    }))
    activateMemoryScope(7, "/cases/demo")
    const oldLoad = loadGlobalMemoryRuntime(7)
    invalidateMemoryCache({ scope: "global", userId: 7 })
    resolveOld(document("global", "旧缓存", "old"))
    await oldLoad

    mocks.state.globalDocument = document("global", "最新缓存", "new")
    const current = await loadGlobalMemoryRuntime(7)
    expect(mocks.readGlobalMemory).toHaveBeenCalledTimes(2)
    expect(current.document.content).toBe("最新缓存")
  })
})
