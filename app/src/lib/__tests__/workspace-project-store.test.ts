import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkspaceSessionV1, WorkspaceSessionV2 } from "@/types/workspace"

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
    const sessionA: WorkspaceSessionV2 = {
      version: 2,
      panes: [{
        id: "primary",
        tabs: [{ id: "view:assistant", type: "view", view: "assistant", title: "AI 助手", closable: false }],
        activeTabId: "view:assistant",
      }],
      focusedPaneId: "primary",
      splitLayout: null,
    }
    const sessionB: WorkspaceSessionV2 = {
      version: 2,
      panes: [
        {
          id: "primary",
          tabs: [{ id: "view:assistant", type: "view", view: "assistant", title: "AI 助手", closable: false }],
          activeTabId: "view:assistant",
        },
        {
          id: "secondary",
          tabs: [{ id: "view:search", type: "view", view: "search", title: "搜索", closable: true }],
          activeTabId: "view:search",
        },
      ],
      focusedPaneId: "secondary",
      splitLayout: { primary: 45, secondary: 55 },
    }

    void queueWorkspaceSessionSave("C:\\Cases\\A\\", sessionA)
    void queueWorkspaceSessionSave("C:/Cases/B", sessionB)
    await flushWorkspacePersistence()

    await expect(loadWorkspaceSession("C:/Cases/A")).resolves.toEqual(sessionA)
    await expect(loadWorkspaceSession("C:\\Cases\\B\\")).resolves.toEqual(sessionB)
  })

  it("falls back to legacy V1 data when no V2 session exists", async () => {
    const legacy: WorkspaceSessionV1 = {
      version: 1,
      tabs: [{ id: "view:assistant", type: "view", view: "assistant", title: "AI 助手", closable: false }],
      activeTabId: "view:assistant",
    }
    mocks.values.set("workspaceSessionsV1", {
      "c:/cases/a": legacy,
    })

    await expect(loadWorkspaceSession("C:\\Cases\\A\\")).resolves.toEqual(legacy)
  })
})
