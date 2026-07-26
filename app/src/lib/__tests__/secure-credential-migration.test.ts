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
import { loadLlmConfig, saveLlmConfig } from "@/lib/project-store"

const store = {
  get: mocks.get,
  set: mocks.set,
  delete: mocks.delete,
}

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

  it("migrates provider API keys and rewrites app-state without plaintext secrets", async () => {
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

    const loaded = await loadLlmConfig()

    expect(loaded?.apiKeys).toMatchObject({
      openai: "openai-secret",
      glm: "glm-secret",
    })
    expect(mocks.setSecure).toHaveBeenCalledWith("llm.api_key.openai", "openai-secret")
    expect(mocks.setSecure).toHaveBeenCalledWith("llm.api_key.glm", "glm-secret")
    expect(mocks.setSecure).toHaveBeenCalledWith("ocr.baidu.api_key", "baidu-ak")
    expect(mocks.setSecure).toHaveBeenCalledWith("ocr.baidu.secret_key", "baidu-sk")
    const rewritten = mocks.set.mock.calls.find(([key]) => key === "llmConfig")?.[1]
    expect(rewritten).not.toHaveProperty("apiKeys")
    expect(rewritten).toHaveProperty("baiduOcr", { mode: "office_document" })
  })

  it.each([
    ["xhigh", "xhigh", "high"],
    ["high", "high", "high"],
    ["off", "xhigh", "off"],
  ] as const)(
    "migrates legacy thinkingLevel=%s into separate effort and toggle settings",
    async (legacyLevel, effortLevel, thinkingLevel) => {
      mocks.values.set("llmConfig", {
        selectedProvider: "openai",
        selectedModel: "gpt-5.6-luna",
        thinkingLevel: legacyLevel,
        maxContextSize: 204800,
      })

      await expect(loadLlmConfig()).resolves.toMatchObject({
        effortLevel,
        thinkingLevel,
      })
      expect(mocks.values.get("llmConfig")).toEqual(expect.objectContaining({
        effortLevel,
        thinkingLevel,
      }))
    },
  )

  it("keeps compatibility with the legacy thinkingEnabled boolean", async () => {
    mocks.values.set("llmConfig", {
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingEnabled: true,
      maxContextSize: 204800,
    })

    await expect(loadLlmConfig()).resolves.toMatchObject({
      effortLevel: "xhigh",
      thinkingLevel: "high",
    })
    expect(mocks.values.get("llmConfig")).toEqual(expect.objectContaining({
      effortLevel: "xhigh",
      thinkingLevel: "high",
    }))
  })

  it("persists reasoning migration without dropping local keys when secure storage is unavailable", async () => {
    mocks.available.mockResolvedValue(false)
    mocks.values.set("llmConfig", {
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

    await expect(loadLlmConfig()).resolves.toMatchObject({
      effortLevel: "xhigh",
      thinkingLevel: "high",
      apiKeys: { glm: "local-glm-key" },
    })
    expect(mocks.values.get("llmConfig")).toEqual(expect.objectContaining({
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

    await saveLlmConfig(config)

    expect(mocks.setSecure).toHaveBeenCalledWith("llm.api_key.openai", "openai-secret")
    expect(mocks.setSecure).toHaveBeenCalledWith("ocr.baidu.api_key", "baidu-ak")
    expect(mocks.setSecure).toHaveBeenCalledWith("ocr.baidu.secret_key", "baidu-sk")
    const persisted = mocks.set.mock.calls.find(([key]) => key === "llmConfig")?.[1]
    expect(persisted).toEqual(expect.objectContaining({
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
      effortLevel: "max",
    }))
    expect(persisted).not.toHaveProperty("apiKeys")
    expect(persisted).toHaveProperty("baiduOcr", { mode: "document_parse" })
  })

  it("loads Baidu OCR credentials from secure storage", async () => {
    mocks.values.set("llmConfig", {
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingLevel: "off",
      maxContextSize: 204800,
      baiduOcr: { mode: "office_document" },
    })
    mocks.getSecure.mockImplementation(async (key?: string) => {
      if (key === "llm.api_key.glm") return "glm-secret"
      if (key === "ocr.baidu.api_key") return "baidu-ak"
      if (key === "ocr.baidu.secret_key") return "baidu-sk"
      return null
    })

    await expect(loadLlmConfig()).resolves.toMatchObject({
      apiKeys: { glm: "glm-secret" },
      baiduOcr: {
        apiKey: "baidu-ak",
        secretKey: "baidu-sk",
        mode: "office_document",
      },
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

    await saveLlmConfig(config)

    expect(mocks.setSecure).not.toHaveBeenCalled()
    expect(mocks.values.get("llmConfig")).toEqual(expect.objectContaining({
      apiKeys: expect.objectContaining({ openai: "dev-openai-secret" }),
      baiduOcr: {
        apiKey: "dev-baidu-ak",
        secretKey: "dev-baidu-sk",
        mode: "accurate_basic",
      },
    }))
  })

  it("does not erase plaintext provider keys when secure migration fails", async () => {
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
    mocks.setSecure.mockRejectedValueOnce(new Error("keychain denied"))

    await expect(loadLlmConfig()).rejects.toThrow("keychain denied")

    expect(mocks.values.get("llmConfig")).toEqual(legacyConfig)
    expect(mocks.set).not.toHaveBeenCalled()
  })
})
