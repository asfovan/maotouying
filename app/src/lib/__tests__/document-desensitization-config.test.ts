import { beforeEach, describe, expect, it, vi } from "vitest"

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

import {
  flushDocumentDesensitizationConfigPersistence,
  loadDocumentDesensitizationConfig,
  normalizeDocumentDesensitizationConfig,
  queueDocumentDesensitizationConfigSave,
  resetDocumentDesensitizationConfigPersistenceForTests,
} from "@/lib/document-desensitization-config"
import { DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG } from "@/lib/document-desensitization-prompts"

describe("document desensitization global config", () => {
  beforeEach(() => {
    mocks.values.clear()
    mocks.store.get.mockClear()
    mocks.store.set.mockClear()
    resetDocumentDesensitizationConfigPersistenceForTests()
  })

  it("persists complete configs independently for each account", async () => {
    void queueDocumentDesensitizationConfigSave(1, {
      selectedFieldIds: ["personal_name"],
      fieldOverrides: {
        personal_name: { title: "姓名", description: "账号一规则" },
      },
      customFields: [{
        id: "project",
        title: "项目名称",
        description: "替换项目名称",
        enabled: false,
      }],
    })
    void queueDocumentDesensitizationConfigSave(2, {
      selectedFieldIds: ["phone_number"],
      fieldOverrides: {},
      customFields: [],
    })
    await flushDocumentDesensitizationConfigPersistence()

    await expect(loadDocumentDesensitizationConfig(1)).resolves.toEqual({
      selectedFieldIds: ["personal_name"],
      fieldOverrides: {
        personal_name: { title: "姓名", description: "账号一规则" },
      },
      customFields: [{
        id: "project",
        title: "项目名称",
        description: "替换项目名称",
        enabled: false,
      }],
    })
    await expect(loadDocumentDesensitizationConfig(2)).resolves.toMatchObject({
      selectedFieldIds: ["phone_number"],
      customFields: [],
    })
  })

  it("falls back to defaults for missing or damaged versioned data", async () => {
    mocks.values.set("documentDesensitizationConfigsV1", {
      version: 999,
      users: { 1: { config: { selectedFieldIds: [] } } },
    })

    await expect(loadDocumentDesensitizationConfig(1)).resolves.toEqual(
      normalizeDocumentDesensitizationConfig(DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG),
    )
  })

  it("normalizes invalid field ids while preserving an explicitly empty selection", () => {
    expect(normalizeDocumentDesensitizationConfig({
      selectedFieldIds: ["phone_number", "unknown", "phone_number"],
      fieldOverrides: { unknown: { title: "x", description: "y" } },
      customFields: [{ id: "", title: 1, description: null, enabled: "yes" }],
    })).toEqual({
      selectedFieldIds: ["phone_number"],
      fieldOverrides: {},
      customFields: [{
        id: "custom_1",
        title: "",
        description: "",
        enabled: true,
      }],
    })

    expect(normalizeDocumentDesensitizationConfig({
      selectedFieldIds: [],
      customFields: [],
    }).selectedFieldIds).toEqual([])
  })
})
