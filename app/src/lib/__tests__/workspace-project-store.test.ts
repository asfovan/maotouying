import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkspaceSessionV1 } from "@/types/workspace"

const mocks = vi.hoisted(() => {
  const values = new Map<string, unknown>()
  return {
    values,
    store: {
      get: vi.fn(async (key: string) => values.get(key)),
      set: vi.fn(async (key: string, value: unknown) => {
        values.set(key, value)
      }),
    },
  }
})

vi.mock("@tauri-apps/plugin-store", () => ({
  load: vi.fn(async () => mocks.store),
}))

import { loadWorkspaceSession, queueWorkspaceSessionSave } from "@/lib/project-store"
import { flushWorkspacePersistence, resetWorkspacePersistenceQueueForTests } from "@/lib/workspace-persistence-queue"

describe("workspace project store", () => {
  beforeEach(() => {
    mocks.values.clear()
    mocks.store.get.mockClear()
    mocks.store.set.mockClear()
    resetWorkspacePersistenceQueueForTests()
  })

  it("stores and restores sessions independently for each case", async () => {
    const sessionA: WorkspaceSessionV1 = {
      version: 1,
      tabs: [{ id: "view:assistant", type: "view", view: "assistant", title: "AI 助手", closable: false }],
      activeTabId: "view:assistant",
    }
    const sessionB: WorkspaceSessionV1 = {
      version: 1,
      tabs: [
        { id: "view:assistant", type: "view", view: "assistant", title: "AI 助手", closable: false },
        { id: "view:search", type: "view", view: "search", title: "搜索", closable: true },
      ],
      activeTabId: "view:search",
    }

    void queueWorkspaceSessionSave("C:\\Cases\\A\\", sessionA)
    void queueWorkspaceSessionSave("C:/Cases/B", sessionB)
    await flushWorkspacePersistence()

    await expect(loadWorkspaceSession("C:/Cases/A")).resolves.toEqual(sessionA)
    await expect(loadWorkspaceSession("C:\\Cases\\B\\")).resolves.toEqual(sessionB)
  })
})
