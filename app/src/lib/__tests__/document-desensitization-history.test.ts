import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  value: null as unknown,
  readJsonFile: vi.fn(async () => mocks.value),
  writeJsonFile: vi.fn(async (_path: string, value: unknown) => {
    mocks.value = value
  }),
}))

vi.mock("@/lib/json-file-store", () => ({
  readJsonFile: mocks.readJsonFile,
  writeJsonFile: mocks.writeJsonFile,
}))

import {
  readDocumentDesensitizationHistory,
  replaceDocumentDesensitizationRecord,
  type DocumentDesensitizationHistoryRecord,
} from "@/lib/document-desensitization-history"

function createRecord(id: string, replacementCount: number): DocumentDesensitizationHistoryRecord {
  return {
    id,
    sourceFilePath: "/cases/demo/materials/doc.md",
    sourceFileName: "materials/doc.md",
    outputFilePath: `/cases/demo/drafts/${id}.md`,
    outputFileName: `${id}.md`,
    desensitizedAt: "2024-01-01T00:00:00.000Z",
    replacementCount,
    fieldCount: 1,
    customFieldCount: 0,
    config: { selectedFieldIds: ["phone_number"], customFields: [] },
    result: {
      redactedMarkdown: "xxxxxxxx",
      replacementCount,
      fields: [],
      summary: "完成",
    },
  }
}

describe("document desensitization history", () => {
  beforeEach(() => {
    mocks.value = { records: [createRecord("first", 1), createRecord("second", 2)] }
    mocks.readJsonFile.mockClear()
    mocks.writeJsonFile.mockClear()
  })

  it("replaces a record in place without changing its id or position", async () => {
    const replacement = {
      ...createRecord("ignored", 9),
      desensitizedAt: "2024-02-01T00:00:00.000Z",
    }

    await replaceDocumentDesensitizationRecord("/cases/demo", "first", replacement)

    const index = await readDocumentDesensitizationHistory("/cases/demo")
    expect(index.records.map((record) => record.id)).toEqual(["first", "second"])
    expect(index.records[0]).toMatchObject({
      id: "first",
      replacementCount: 9,
      desensitizedAt: "2024-02-01T00:00:00.000Z",
    })
  })

  it("rejects replacement when the target record has been deleted", async () => {
    await expect(replaceDocumentDesensitizationRecord(
      "/cases/demo",
      "missing",
      createRecord("missing", 3),
    )).rejects.toThrow("已不存在")
    expect(mocks.writeJsonFile).not.toHaveBeenCalled()
  })
})
