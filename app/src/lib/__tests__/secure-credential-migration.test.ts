import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LlmConfig } from "@/stores/app-store"

const mocks = vi.hoisted(() => {
  const values = new Map<string, unknown>()
  return {
    values,
    load: vi.fn(),
    get: vi.fn(async (key: string) => values.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      values.set(key, value)
    }),
    delete: vi.fn(async (key: string) => {
      values.delete(key)
    }),
    available: vi.fn(async () => true),
    getSecure: vi.fn(async (_key?: string) => null as string | null),
    setSecure: vi.fn(async () => {}),
    deleteSecure: vi.fn(async () => {}),
  }
})

vi.mock("@tauri-apps/plugin-store", () => ({
  load: mocks.load,
}))

vi.mock("@/lib/secure-credential-store", () => ({
  isCredentialStoreAvailable: mocks.available,
  getCredential: mocks.getSecure,
  setCredential: mocks.setSecure,
  deleteCredential: mocks.deleteSecure,
}))

import { getAuthTokens, setAuthTokens } from "@/lib/account-store"
import {
  clearManagedLlmCredentials,
  loadLlmConfig,
  saveLlmConfig,
} from "@/lib/project-store"

const store = {
  get: mocks.get,
  set: mocks.set,
  delete: mocks.delete,
}
const USER_ID = 7
const USER_CONFIG_KEY = `llmConfig.user.${USER_ID}.v1`

describe("system secure credential migration", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.values.clear()
    mocks.load.mockResolvedValue(store)
    mocks.available.mockResolvedValue(true)
    mocks.getSecure.mockResolvedValue(null)
  })

  it("moves legacy auth tokens out of account.json", async () => {
    const tokens = {
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresAt: 1_900_000_000_000,
    }
    mocks.values.set("authTokens", tokens)

    await expect(getAuthTokens()).resolves.toEqual(tokens)

    expect(mocks.setSecure).toHaveBeenCalledWith("auth.tokens", JSON.stringify(tokens))
    expect(mocks.delete).toHaveBeenCalledWith("authTokens")
    expect(mocks.values.has("authTokens")).toBe(false)
  })

  it("stores new auth tokens only in the credential manager", async () => {
    const tokens = {
      accessToken: "new-access-token",
      refreshToken: "new-refresh-token",
      expiresAt: 1_900_000_000_000,
    }

    await setAuthTokens(tokens)

    expect(mocks.setSecure).toHaveBeenCalledWith("auth.tokens", JSON.stringify(tokens))
    expect(mocks.delete).toHaveBeenCalledWith("authTokens")
    expect(mocks.set).not.toHaveBeenCalledWith("authTokens", expect.anything())
  })

  it("stores auth tokens in the local Store when secure storage is unavailable", async () => {
    const tokens = {
      accessToken: "dev-access-token",
      refreshToken: "dev-refresh-token",
      expiresAt: 1_900_000_000_000,
    }
    mocks.available.mockResolvedValue(false)

    await setAuthTokens(tokens)

    expect(mocks.setSecure).not.toHaveBeenCalled()
    expect(mocks.values.get("authTokens")).toEqual(tokens)
  })

  it("keeps legacy auth tokens when secure migration is denied", async () => {
    const tokens = {
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresAt: 1_900_000_000_000,
    }
    mocks.values.set("authTokens", tokens)
    mocks.setSecure.mockRejectedValueOnce(new Error("permission denied"))

    await expect(getAuthTokens()).rejects.toThrow("permission denied")

    expect(mocks.values.get("authTokens")).toEqual(tokens)
    expect(mocks.delete).not.toHaveBeenCalledWith("authTokens")
  })

  it("clears legacy device-level LLM settings instead of migrating them", async () => {
    mocks.values.set("llmConfig", {
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
      thinkingLevel: "off",
      maxContextSize: 204800,
      apiKeys: {
        openai: "openai-secret",
        anthropic: "",
        glm: "glm-secret",
        minimax: "",
        deepseek: "",
      },
      baiduOcr: {
        apiKey: "baidu-ak",
        secretKey: "baidu-sk",
        mode: "office_document",
      },
    })

    await expect(loadLlmConfig(USER_ID)).resolves.toBeNull()

    expect(mocks.delete).toHaveBeenCalledWith("llmConfig")
    expect(mocks.deleteSecure).toHaveBeenCalledWith("llm.api_key.openai")
    expect(mocks.deleteSecure).toHaveBeenCalledWith("llm.api_key.glm")
    expect(mocks.deleteSecure).toHaveBeenCalledWith("ocr.baidu.api_key")
    expect(mocks.deleteSecure).toHaveBeenCalledWith("ocr.baidu.secret_key")
    expect(mocks.values.get("migration.llmConfig.accountIsolation.v1")).toBe(true)
  })

  it.each([
    ["xhigh", "xhigh", "off"],
    ["high", "high", "off"],
    ["off", "xhigh", "off"],
  ] as const)(
    "migrates legacy OpenAI thinkingLevel=%s into effort without leaking a toggle",
    async (legacyLevel, effortLevel, thinkingLevel) => {
      mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
      mocks.values.set(USER_CONFIG_KEY, {
        selectedProvider: "openai",
        selectedModel: "gpt-5.6-luna",
        thinkingLevel: legacyLevel,
        maxContextSize: 204800,
      })

      await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({
        effortLevel,
        thinkingLevel,
      })
      expect(mocks.values.get(USER_CONFIG_KEY)).toEqual(expect.objectContaining({
        effortLevel,
        thinkingLevel,
      }))
    },
  )

  it("keeps compatibility with the legacy thinkingEnabled boolean", async () => {
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    mocks.values.set(USER_CONFIG_KEY, {
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingEnabled: true,
      maxContextSize: 204800,
    })

    await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({
      effortLevel: "xhigh",
      thinkingLevel: "high",
      thinkingLevelsByModel: { "glm:glm-5.1": "high" },
    })
    expect(mocks.values.get(USER_CONFIG_KEY)).toEqual(expect.objectContaining({
      effortLevel: "xhigh",
      thinkingLevel: "high",
      thinkingLevelsByModel: { "glm:glm-5.1": "high" },
    }))
  })

  it("loads a saved toggle for one model without applying it to the selected OpenAI model", async () => {
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    mocks.values.set(USER_CONFIG_KEY, {
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
      effortLevel: "xhigh",
      thinkingLevel: "high",
      thinkingLevelsByModel: {
        "deepseek:deepseek-v4-pro": "high",
      },
      maxContextSize: 204800,
    })

    await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({
      thinkingLevel: "off",
      thinkingLevelsByModel: {
        "deepseek:deepseek-v4-pro": "high",
      },
    })
  })

  it("persists reasoning migration without dropping local keys when secure storage is unavailable", async () => {
    mocks.available.mockResolvedValue(false)
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    mocks.values.set(USER_CONFIG_KEY, {
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingLevel: "xhigh",
      maxContextSize: 204800,
      apiKeys: {
        openai: "",
        anthropic: "",
        glm: "local-glm-key",
        minimax: "",
        deepseek: "",
      },
    })

    await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({
      effortLevel: "xhigh",
      thinkingLevel: "high",
      apiKeys: { glm: "local-glm-key" },
    })
    expect(mocks.values.get(USER_CONFIG_KEY)).toEqual(expect.objectContaining({
      effortLevel: "xhigh",
      thinkingLevel: "high",
      apiKeys: expect.objectContaining({ glm: "local-glm-key" }),
    }))
  })

  it("writes provider keys to secure storage and persists only non-secret settings", async () => {
    const config = {
      apiKeys: {
        openai: "openai-secret",
        anthropic: "",
        glm: "",
        minimax: "",
        deepseek: "",
      },
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
      effortLevel: "max",
      thinkingLevel: "off",
      thinkingLevelsByModel: {
        "deepseek:deepseek-v4-pro": "high",
      },
      maxContextSize: 204800,
      ocrApiUrl: "",
      ocrModel: "",
      baiduOcr: {
        apiKey: "baidu-ak",
        secretKey: "baidu-sk",
        mode: "document_parse",
      },
      webSearchEnabled: false,
    } as LlmConfig

    await saveLlmConfig(USER_ID, config)

    expect(mocks.setSecure).toHaveBeenCalledWith(`user.${USER_ID}.llm.api_key.openai`, "openai-secret")
    expect(mocks.setSecure).toHaveBeenCalledWith(`user.${USER_ID}.ocr.baidu.api_key`, "baidu-ak")
    expect(mocks.setSecure).toHaveBeenCalledWith(`user.${USER_ID}.ocr.baidu.secret_key`, "baidu-sk")
    const persisted = mocks.set.mock.calls.find(([key]) => key === USER_CONFIG_KEY)?.[1]
    expect(persisted).toEqual(expect.objectContaining({
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
      effortLevel: "max",
      thinkingLevelsByModel: {
        "deepseek:deepseek-v4-pro": "high",
      },
    }))
    expect(persisted).not.toHaveProperty("apiKeys")
    expect(persisted).toHaveProperty("baiduOcr", { mode: "document_parse" })
  })

  it("loads Baidu OCR credentials from secure storage", async () => {
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    mocks.values.set(USER_CONFIG_KEY, {
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingLevel: "off",
      maxContextSize: 204800,
      baiduOcr: { mode: "office_document" },
    })
    mocks.getSecure.mockImplementation(async (key?: string) => {
      if (key === `user.${USER_ID}.llm.api_key.glm`) return "glm-secret"
      if (key === `user.${USER_ID}.ocr.baidu.api_key`) return "baidu-ak"
      if (key === `user.${USER_ID}.ocr.baidu.secret_key`) return "baidu-sk"
      return null
    })

    await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({
      apiKeys: { glm: "glm-secret" },
      baiduOcr: {
        apiKey: "baidu-ak",
        secretKey: "baidu-sk",
        mode: "office_document",
      },
    })
  })

  it("loads model and OCR credentials independently for different accounts", async () => {
    const otherUserId = 8
    const otherConfigKey = `llmConfig.user.${otherUserId}.v1`
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    mocks.values.set(USER_CONFIG_KEY, {
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingLevel: "off",
      maxContextSize: 204800,
      baiduOcr: { mode: "office_document" },
    })
    mocks.values.set(otherConfigKey, {
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
      thinkingLevel: "high",
      maxContextSize: 102400,
      baiduOcr: { mode: "accurate_basic" },
    })
    mocks.getSecure.mockImplementation(async (key?: string) => {
      if (key === `user.${USER_ID}.llm.api_key.glm`) return "user-7-glm"
      if (key === `user.${USER_ID}.ocr.baidu.api_key`) return "user-7-baidu-ak"
      if (key === `user.${USER_ID}.ocr.baidu.secret_key`) return "user-7-baidu-sk"
      if (key === `user.${otherUserId}.llm.api_key.deepseek`) return "user-8-deepseek"
      return null
    })

    await expect(loadLlmConfig(USER_ID)).resolves.toMatchObject({
      selectedProvider: "glm",
      apiKeys: { glm: "user-7-glm", deepseek: "" },
      baiduOcr: { apiKey: "user-7-baidu-ak", secretKey: "user-7-baidu-sk" },
    })
    await expect(loadLlmConfig(otherUserId)).resolves.toMatchObject({
      selectedProvider: "deepseek",
      apiKeys: { glm: "", deepseek: "user-8-deepseek" },
      baiduOcr: { apiKey: "", secretKey: "" },
    })
  })

  it("keeps provider keys in the local Store when secure storage is unavailable", async () => {
    const config = {
      apiKeys: {
        openai: "dev-openai-secret",
        anthropic: "",
        glm: "",
        minimax: "",
        deepseek: "",
      },
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
      effortLevel: "xhigh",
      thinkingLevel: "off",
      maxContextSize: 204800,
      ocrApiUrl: "",
      ocrModel: "",
      baiduOcr: {
        apiKey: "dev-baidu-ak",
        secretKey: "dev-baidu-sk",
        mode: "accurate_basic",
      },
      webSearchEnabled: false,
    } as LlmConfig
    mocks.available.mockResolvedValue(false)

    await saveLlmConfig(USER_ID, config)

    expect(mocks.setSecure).not.toHaveBeenCalled()
    expect(mocks.values.get(USER_CONFIG_KEY)).toEqual(expect.objectContaining({
      apiKeys: expect.objectContaining({ openai: "dev-openai-secret" }),
      baiduOcr: {
        apiKey: "dev-baidu-ak",
        secretKey: "dev-baidu-sk",
        mode: "accurate_basic",
      },
    }))
  })

  it("clears only account-managed credentials from secure storage", async () => {
    const storedConfig = {
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
      thinkingLevel: "high",
      maxContextSize: 204800,
      baiduOcr: { mode: "office_document" },
    }
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    mocks.values.set(USER_CONFIG_KEY, storedConfig)

    await clearManagedLlmCredentials(USER_ID)

    expect(mocks.deleteSecure).toHaveBeenCalledWith(`user.${USER_ID}.llm.api_key.openai`)
    expect(mocks.deleteSecure).toHaveBeenCalledWith(`user.${USER_ID}.llm.api_key.anthropic`)
    expect(mocks.deleteSecure).not.toHaveBeenCalledWith(`user.${USER_ID}.llm.api_key.deepseek`)
    expect(mocks.deleteSecure).not.toHaveBeenCalledWith(`user.${USER_ID}.ocr.baidu.api_key`)
    expect(mocks.values.get(USER_CONFIG_KEY)).toEqual(storedConfig)
  })

  it("preserves user-provided and OCR keys when clearing managed fallback credentials", async () => {
    mocks.available.mockResolvedValue(false)
    mocks.values.set("migration.llmConfig.accountIsolation.v1", true)
    mocks.values.set(USER_CONFIG_KEY, {
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
      thinkingLevel: "high",
      maxContextSize: 204800,
      apiKeys: {
        openai: "managed-openai",
        anthropic: "managed-anthropic",
        glm: "user-glm",
        minimax: "user-minimax",
        deepseek: "user-deepseek",
      },
      baiduOcr: {
        apiKey: "baidu-ak",
        secretKey: "baidu-sk",
        mode: "office_document",
      },
    })

    await clearManagedLlmCredentials(USER_ID)

    expect(mocks.values.get(USER_CONFIG_KEY)).toEqual(expect.objectContaining({
      apiKeys: {
        openai: "",
        anthropic: "",
        glm: "user-glm",
        minimax: "user-minimax",
        deepseek: "user-deepseek",
      },
      baiduOcr: {
        apiKey: "baidu-ak",
        secretKey: "baidu-sk",
        mode: "office_document",
      },
    }))
  })

  it("does not mark legacy cleanup complete when credential deletion fails", async () => {
    const legacyConfig = {
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
      thinkingLevel: "off",
      maxContextSize: 204800,
      apiKeys: {
        openai: "openai-secret",
        anthropic: "",
        glm: "",
        minimax: "",
        deepseek: "",
      },
    }
    mocks.values.set("llmConfig", legacyConfig)
    mocks.deleteSecure.mockRejectedValueOnce(new Error("keychain denied"))

    await expect(loadLlmConfig(USER_ID)).rejects.toThrow("keychain denied")

    expect(mocks.values.get("llmConfig")).toEqual(legacyConfig)
    expect(mocks.values.has("migration.llmConfig.accountIsolation.v1")).toBe(false)
  })
})
