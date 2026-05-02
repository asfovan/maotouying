import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DocumentDesensitizationHistoryRecord } from "@/lib/document-desensitization-history"
import {
  DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  type DocumentDesensitizationConfig,
} from "@/lib/document-desensitization-prompts"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"

describe("document-desensitization-store", () => {
  beforeEach(() => {
    useDocumentDesensitizationStore.setState({
      phase: "idle",
      documentFilePath: null,
      config: DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
      result: null,
      desensitizedAt: null,
      error: null,
      progressMessage: "",
      sourceText: "",
      abortController: null,
      startedAt: null,
      durationMs: null,
    })
  })

  it("loads a completed desensitization record from history", () => {
    const record: DocumentDesensitizationHistoryRecord = {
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
      config: record.config,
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

  it("aborts the active run when cancelled", () => {
    const controller = new AbortController()
    const abortSpy = vi.spyOn(controller, "abort")

    useDocumentDesensitizationStore.setState({
      phase: "redacting",
      documentFilePath: "/cases/demo/materials/doc.pdf",
      abortController: controller,
      startedAt: Date.now() - 1000,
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

  it("resets completed results back to the global configuration page", () => {
    const controller = new AbortController()
    const abortSpy = vi.spyOn(controller, "abort")
    const config: DocumentDesensitizationConfig = {
      selectedFieldIds: ["phone_number"],
      customFields: [],
    }

    useDocumentDesensitizationStore.setState({
      phase: "done",
      documentFilePath: "/cases/demo/materials/doc.pdf",
      config,
      result: {
        redactedMarkdown: "手机号：xxxxxxxx",
        replacementCount: 1,
        fields: [{ title: "电话号码", count: 1, notes: "" }],
        summary: "完成",
      },
      desensitizedAt: new Date("2024-01-01T08:00:00.000Z"),
      abortController: controller,
      sourceText: "手机号：13800000000",
    })

    useDocumentDesensitizationStore.getState().resetToConfig()

    expect(abortSpy).toHaveBeenCalledTimes(1)
    expect(useDocumentDesensitizationStore.getState()).toMatchObject({
      phase: "configuring",
      documentFilePath: null,
      config,
      result: null,
      desensitizedAt: null,
      sourceText: "",
      abortController: null,
    })
  })
})
