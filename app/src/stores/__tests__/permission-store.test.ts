import { beforeEach, describe, expect, it, vi } from "vitest"

const storeMock = vi.hoisted(() => ({
  saved: new Map<string, unknown>(),
  set: vi.fn(async (key: string, value: unknown) => {
    storeMock.saved.set(key, value)
  }),
  get: vi.fn(async (key: string) => storeMock.saved.get(key)),
}))

vi.mock("@tauri-apps/plugin-store", () => ({
  load: vi.fn(async () => storeMock),
}))

import { usePermissionStore } from "@/stores/permission-store"

async function waitForPendingAsk() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const ask = usePermissionStore.getState().pendingAsks[0]
    if (ask) {
      return ask
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  throw new Error("permission ask was not created")
}

describe("permission-store", () => {
  beforeEach(() => {
    storeMock.saved.clear()
    storeMock.set.mockClear()
    storeMock.get.mockClear()
    usePermissionStore.setState({
      alwaysAllowed: [],
      alwaysAllowedGrantedAt: {},
      sessionDenied: [],
      pendingAsks: [],
      initialized: false,
    })
  })

  it("persists ordinary permissions as always after allow", async () => {
    const promise = usePermissionStore.getState().requestPermission("write_new_draft", {
      title: "AI 想要创建草稿",
      path: "drafts/a.md",
    })
    const ask = await waitForPendingAsk()

    expect(ask).toMatchObject({
      tag: "write_new_draft",
      highRisk: false,
    })

    usePermissionStore.getState().decide(ask.id, "allow")
    await expect(promise).resolves.toBe("allow")
    expect(usePermissionStore.getState().alwaysAllowed).toContain("write_new_draft")
    expect(usePermissionStore.getState().alwaysAllowedGrantedAt.write_new_draft).toEqual(
      expect.any(Number),
    )
    expect(storeMock.saved.get("aiPermissionAlwaysAllowed")).toContain("write_new_draft")
    expect(storeMock.saved.get("aiPermissionAlwaysAllowedGrantedAt")).toMatchObject({
      write_new_draft: expect.any(Number),
    })

    await expect(
      usePermissionStore.getState().requestPermission("write_new_draft", {
        title: "AI 想要创建草稿",
      }),
    ).resolves.toBe("allow")
    expect(usePermissionStore.getState().pendingAsks).toHaveLength(0)
  })

  it("keeps rejected permissions denied until the session denial is cleared", async () => {
    const promise = usePermissionStore.getState().requestPermission("overwrite_draft", {
      title: "AI 想要覆盖草稿",
    })
    const ask = await waitForPendingAsk()
    usePermissionStore.getState().decide(ask.id, "reject")

    await expect(promise).resolves.toBe("reject")
    await expect(
      usePermissionStore.getState().requestPermission("overwrite_draft", {
        title: "AI 想要覆盖草稿",
      }),
    ).resolves.toBe("reject")
    expect(usePermissionStore.getState().pendingAsks).toHaveLength(0)

    usePermissionStore.getState().clearSessionDenied()
    const retry = usePermissionStore.getState().requestPermission("overwrite_draft", {
      title: "AI 想要覆盖草稿",
    })
    const retryAsk = await waitForPendingAsk()
    expect(usePermissionStore.getState().pendingAsks).toHaveLength(1)
    usePermissionStore.getState().decide(retryAsk.id, "reject")
    await retry
  })

  it("does not persist high-risk permissions after allow", async () => {
    const first = usePermissionStore.getState().requestPermission("overwrite_material", {
      title: "AI 想要覆盖原始材料",
      path: "materials/a.md",
    })
    const firstAsk = await waitForPendingAsk()

    expect(firstAsk).toMatchObject({
      tag: "overwrite_material",
      highRisk: true,
    })

    usePermissionStore.getState().decide(firstAsk.id, "allow")
    await expect(first).resolves.toBe("allow")
    expect(usePermissionStore.getState().alwaysAllowed).not.toContain("overwrite_material")
    expect(usePermissionStore.getState().alwaysAllowedGrantedAt.overwrite_material).toBeUndefined()
    expect(storeMock.saved.get("aiPermissionAlwaysAllowed")).toBeUndefined()

    const second = usePermissionStore.getState().requestPermission("overwrite_material", {
      title: "AI 想要覆盖原始材料",
      path: "materials/a.md",
    })
    const secondAsk = await waitForPendingAsk()
    expect(secondAsk.id).not.toBe(firstAsk.id)
    usePermissionStore.getState().decide(secondAsk.id, "reject")
    await expect(second).resolves.toBe("reject")
  })
})
