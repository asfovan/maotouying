import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  loadDocumentDesensitizationConfig: vi.fn(),
}))

vi.mock("@/lib/document-desensitization-config", async () => {
  const actual = await vi.importActual<typeof import("@/lib/document-desensitization-config")>(
    "@/lib/document-desensitization-config",
  )
  return {
    ...actual,
    loadDocumentDesensitizationConfig: mocks.loadDocumentDesensitizationConfig,
  }
})

import type { DocumentDesensitizationHistoryRecord } from "@/lib/document-desensitization-history"
import {
  DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  type DocumentDesensitizationConfig,
} from "@/lib/document-desensitization-prompts"
import { snapshotDocumentDesensitizationConfig } from "@/lib/document-desensitization-config"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"

const GLOBAL_CONFIG: DocumentDesensitizationConfig = {
  selectedFieldIds: ["personal_name"],
  fieldOverrides: {},
  customFields: [{
    id: "global-project",
    title: "项目名称",
    description: "替换项目名称",
    enabled: true,
  }],
}

function createRecord(): DocumentDesensitizationHistoryRecord {
  return {
    id: "desensitization-1",
    sourceFilePath: "/cases/demo/materials/doc.pdf",
    sourceFileName: "materials/doc.pdf",
    outputFilePath: "/cases/demo/drafts/脱敏-doc.md",
    outputFileName: "脱敏-doc.md",
    desensitizedAt: "2024-01-01T08:00:00.000Z",
    replacementCount: 3,
    fieldCount: 2,
    customFieldCount: 0,
    durationMs: 1200,
    config: {
      selectedFieldIds: ["phone_number", "id_number"],
      customFields: [],
    },
    result: {
      redactedMarkdown: "手机号：xxxxxxxx",
      replacementCount: 3,
      fields: [{ title: "电话号码", count: 1, notes: "" }],
      summary: "已完成脱敏。",
      outputPath: "/cases/demo/drafts/脱敏-doc.md",
      durationMs: 1200,
    },
  }
}

describe("document-desensitization-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.loadDocumentDesensitizationConfig.mockResolvedValue(GLOBAL_CONFIG)
    useDocumentDesensitizationStore.getState().clearForAccountChange()
    useDocumentDesensitizationStore.setState({
      globalConfig: snapshotDocumentDesensitizationConfig(GLOBAL_CONFIG),
      globalConfigUserId: 42,
      globalConfigSaveStatus: "saved",
    })
  })

  it("loads history snapshots without modifying the account-global config", () => {
    const record = createRecord()
    useDocumentDesensitizationStore.setState({
      error: "旧错误",
      progressMessage: "旧进度",
      sourceText: "旧正文",
      abortController: new AbortController(),
    })

    useDocumentDesensitizationStore.getState().loadFromHistory(record)

    expect(useDocumentDesensitizationStore.getState()).toMatchObject({
      documentFilePath: "/cases/demo/materials/doc.pdf",
      phase: "done",
      globalConfig: GLOBAL_CONFIG,
      resultConfigSnapshot: record.config,
      activeHistoryRecordId: record.id,
      result: record.result,
      error: null,
      progressMessage: "",
      sourceText: "",
      abortController: null,
      durationMs: 1200,
    })
    expect(useDocumentDesensitizationStore.getState().desensitizedAt?.toISOString()).toBe(
      record.desensitizedAt,
    )
  })

  it("freezes the latest global config when replacing a history result", () => {
    const record = createRecord()
    useDocumentDesensitizationStore.getState().loadFromHistory(record)

    expect(useDocumentDesensitizationStore.getState().prepareHistoryReplacement()).toBe(true)
    expect(useDocumentDesensitizationStore.getState()).toMatchObject({
      pendingRunConfigSnapshot: GLOBAL_CONFIG,
      pendingHistoryReplacement: {
        recordId: record.id,
        outputPath: record.outputFilePath,
      },
    })
  })

  it("freezes the complete latest global config when preparing a new run", () => {
    useDocumentDesensitizationStore.getState().prepareNewRun()

    expect(useDocumentDesensitizationStore.getState().pendingRunConfigSnapshot).toEqual({
      selectedFieldIds: ["personal_name"],
      fieldOverrides: {},
      customFields: [{
        id: "global-project",
        title: "项目名称",
        description: "替换项目名称",
        enabled: true,
      }],
    })
  })

  it("aborts an active new run and returns to the configuration page", () => {
    const controller = new AbortController()
    const abortSpy = vi.spyOn(controller, "abort")

    useDocumentDesensitizationStore.setState({
      phase: "redacting",
      documentFilePath: "/cases/demo/materials/doc.pdf",
      abortController: controller,
      startedAt: Date.now() - 1000,
      activeHistoryRecordId: null,
      result: null,
    })

    useDocumentDesensitizationStore.getState().cancel()

    expect(abortSpy).toHaveBeenCalledTimes(1)
    expect(useDocumentDesensitizationStore.getState()).toMatchObject({
      phase: "configuring",
      abortController: null,
      progressMessage: "已停止文档脱敏",
      durationMs: expect.any(Number),
    })
  })

  it("clears history context but keeps the source file and global config", () => {
    const record = createRecord()
    const controller = new AbortController()
    const abortSpy = vi.spyOn(controller, "abort")
    useDocumentDesensitizationStore.getState().loadFromHistory(record)
    useDocumentDesensitizationStore.setState({ abortController: controller })

    useDocumentDesensitizationStore.getState().resetToConfig()

    expect(abortSpy).toHaveBeenCalledTimes(1)
    expect(useDocumentDesensitizationStore.getState()).toMatchObject({
      phase: "configuring",
      documentFilePath: record.sourceFilePath,
      globalConfig: GLOBAL_CONFIG,
      result: null,
      resultConfigSnapshot: null,
      activeHistoryRecordId: null,
      desensitizedAt: null,
      sourceText: "",
      abortController: null,
    })
  })

  it("uses defaults when account context is cleared", () => {
    useDocumentDesensitizationStore.getState().clearForAccountChange()

    expect(useDocumentDesensitizationStore.getState()).toMatchObject({
      globalConfig: DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
      globalConfigUserId: null,
      activeHistoryRecordId: null,
      result: null,
    })
  })

  it("lazily loads and reuses the current account config for non-page task entries", async () => {
    useDocumentDesensitizationStore.getState().clearForAccountChange()

    const [first, second] = await Promise.all([
      useDocumentDesensitizationStore.getState().ensureGlobalConfig(42),
      useDocumentDesensitizationStore.getState().ensureGlobalConfig(42),
    ])

    expect(mocks.loadDocumentDesensitizationConfig).toHaveBeenCalledTimes(1)
    expect(mocks.loadDocumentDesensitizationConfig).toHaveBeenCalledWith(42)
    expect(first).toEqual(GLOBAL_CONFIG)
    expect(second).toEqual(GLOBAL_CONFIG)
    expect(useDocumentDesensitizationStore.getState()).toMatchObject({
      globalConfigUserId: 42,
      globalConfigSaveStatus: "saved",
      globalConfig: GLOBAL_CONFIG,
    })

    await useDocumentDesensitizationStore.getState().ensureGlobalConfig(42)
    expect(mocks.loadDocumentDesensitizationConfig).toHaveBeenCalledTimes(1)
  })
})
