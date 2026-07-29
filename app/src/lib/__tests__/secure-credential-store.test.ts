import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  load: vi.fn(),
}))

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}))

vi.mock("@tauri-apps/plugin-store", () => ({
  load: mocks.load,
}))

describe("secure credential storage mode", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it("retries a transient Tauri invoke failure instead of caching local mode", async () => {
    mocks.invoke
      .mockRejectedValueOnce(new Error("runtime not ready"))
      .mockResolvedValueOnce("secure")

    const { getCredentialStorageMode } = await import("@/lib/secure-credential-store")

    await expect(getCredentialStorageMode()).resolves.toBe("secure")
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
    expect(mocks.invoke).toHaveBeenCalledWith("credential_storage_mode")
  })

  it("shares one successful storage-mode lookup across callers", async () => {
    mocks.invoke.mockResolvedValue("development_local")

    const { getCredentialStorageMode } = await import("@/lib/secure-credential-store")

    await expect(Promise.all([
      getCredentialStorageMode(),
      getCredentialStorageMode(),
    ])).resolves.toEqual(["development_local", "development_local"])
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })

  it("imports selected production credentials into the isolated development store", async () => {
    const store = {
      get: vi.fn(),
      set: vi.fn().mockResolvedValue(undefined),
    }
    mocks.load.mockResolvedValue(store)
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "credential_storage_mode") {
        return "development_local"
      }
      if (command === "import_development_keychain_credentials") {
        return {
          values: {
            "auth.tokens": "stored-auth",
            "user.7.llm.api_key.glm": "stored-glm",
          },
          failedKeys: [],
        }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    const { importDevelopmentKeychainCredentials } = await import(
      "@/lib/secure-credential-store"
    )
    const keys = ["auth.tokens", "user.7.llm.api_key.glm"]

    await expect(importDevelopmentKeychainCredentials(keys, { allowUi: true })).resolves.toEqual({
      values: {
        "auth.tokens": "stored-auth",
        "user.7.llm.api_key.glm": "stored-glm",
      },
      failedKeys: [],
    })
    expect(mocks.invoke).toHaveBeenCalledWith(
      "import_development_keychain_credentials",
      { keys, allowUi: true },
    )
    expect(store.set).toHaveBeenCalledWith("auth.tokens", "stored-auth")
    expect(store.set).toHaveBeenCalledWith("user.7.llm.api_key.glm", "stored-glm")
  })
})
