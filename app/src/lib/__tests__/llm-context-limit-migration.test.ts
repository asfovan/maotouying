import { describe, expect, it, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({ values: new Map<string, unknown>() }))
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async (k: string) => mocks.values.get(k),
    set: async (k: string, v: unknown) => { mocks.values.set(k, v) },
    delete: async (k: string) => { mocks.values.delete(k) },
    save: async () => {},
  }),
}))
vi.mock("@/lib/secure-credential-store", () => ({
  isCredentialStoreAvailable: async () => false,
  getCredential: async () => null,
  setCredential: async () => {},
  deleteCredential: async () => {},
}))

const USER_ID = 7
const KEY = `llmConfig.user.${USER_ID}.v1`

describe("输入上下文上限迁移", () => {
  beforeEach(() => {
    mocks.values.clear()
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    vi.resetModules()
  })

  it("旧默认值 204800 迁移到 1M", async () => {
    mocks.values.set(KEY, { selectedProvider: "openai", selectedModel: "gpt-5.6-terra", maxInputContextTokens: 204800 })
    const { loadLlmConfig } = await import("@/lib/project-store")
    await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({ maxInputContextTokens: 1_000_000 })
  })

  it("用户手动设过的其他数值保持不变", async () => {
    mocks.values.set(KEY, { selectedProvider: "openai", selectedModel: "gpt-5.6-terra", maxInputContextTokens: 300_000 })
    const { loadLlmConfig } = await import("@/lib/project-store")
    await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({ maxInputContextTokens: 300_000 })
  })
})
