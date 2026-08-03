import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  getAuthUser: vi.fn(),
  getCredentialStorageMode: vi.fn(),
  getDevelopmentCredentialImportMarker: vi.fn(),
  importDevelopmentKeychainCredentials: vi.fn(),
  setDevelopmentCredentialImportMarker: vi.fn(),
}))

vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: mocks.confirm,
}))

vi.mock("@/lib/account-store", () => ({
  getAuthUser: mocks.getAuthUser,
}))

vi.mock("@/lib/secure-credential-store", () => ({
  getCredentialStorageMode: mocks.getCredentialStorageMode,
  getDevelopmentCredentialImportMarker: mocks.getDevelopmentCredentialImportMarker,
  importDevelopmentKeychainCredentials: mocks.importDevelopmentKeychainCredentials,
  setDevelopmentCredentialImportMarker: mocks.setDevelopmentCredentialImportMarker,
}))

vi.mock("@/lib/zhenguo-models", () => ({
  PROVIDERS: [
    { id: "openai" },
    { id: "anthropic" },
    { id: "glm" },
    { id: "kimi" },
    { id: "minimax" },
    { id: "deepseek" },
  ],
}))

describe("development credential migration", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mocks.getCredentialStorageMode.mockResolvedValue("development_local")
    mocks.getAuthUser.mockResolvedValue({ id: 7 })
    mocks.getDevelopmentCredentialImportMarker.mockResolvedValue(null)
    mocks.confirm.mockResolvedValue(true)
    mocks.importDevelopmentKeychainCredentials.mockResolvedValue({
      values: { "auth.tokens": "stored-auth" },
      failedKeys: [],
    })
    mocks.setDevelopmentCredentialImportMarker.mockResolvedValue(undefined)
  })

  it("copies login and account-scoped provider credentials after explicit approval", async () => {
    const { prepareDevelopmentCredentials } = await import(
      "@/lib/development-credential-migration"
    )

    await expect(prepareDevelopmentCredentials()).resolves.toEqual({
      kind: "restored",
      restoredCount: 1,
      failedCount: 0,
    })
    expect(mocks.getDevelopmentCredentialImportMarker).toHaveBeenCalledWith(
      "migration.keychain.v4.user.7",
    )
    expect(mocks.importDevelopmentKeychainCredentials).toHaveBeenCalledWith(
      [
        "auth.tokens",
        "auth.workflow_entitlement",
        "user.7.llm.api_key.openai",
        "user.7.llm.api_key.anthropic",
        "user.7.llm.api_key.glm",
        "user.7.llm.api_key.kimi",
        "user.7.llm.api_key.minimax",
        "user.7.llm.api_key.deepseek",
        "user.7.ocr.baidu.api_key",
        "user.7.ocr.baidu.secret_key",
        "user.7.mcp.pkulaw.access_token",
      ],
      { allowUi: true },
    )
    expect(mocks.setDevelopmentCredentialImportMarker).toHaveBeenCalledWith(
      "migration.keychain.v4.user.7",
      "completed",
    )
  })

  it("retries a fully denied import on the next development launch", async () => {
    mocks.importDevelopmentKeychainCredentials.mockResolvedValue({
      values: {},
      failedKeys: ["auth.tokens"],
    })
    const { prepareDevelopmentCredentials } = await import(
      "@/lib/development-credential-migration"
    )

    await expect(prepareDevelopmentCredentials()).resolves.toEqual({
      kind: "restored",
      restoredCount: 0,
      failedCount: 1,
    })
    expect(mocks.setDevelopmentCredentialImportMarker).toHaveBeenCalledWith(
      "migration.keychain.v4.user.7",
      "failed",
    )
  })
})
