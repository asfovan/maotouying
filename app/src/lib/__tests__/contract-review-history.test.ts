import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}))

import {
  appendContractReviewRecord,
  type ContractReviewHistoryRecord,
  deleteContractReviewRecord,
  readContractReviewHistory,
} from "@/lib/contract-review-history"

const SAMPLE_RECORD: ContractReviewHistoryRecord = {
  id: "review-1",
  contractFilePath: "/cases/demo/materials/contract.pdf",
  contractFileName: "materials/contract.pdf",
  contractType: "general" as const,
  perspective: "neutral" as const,
  reviewedAt: "2024-01-01T00:00:00.000Z",
  overallAssessment: "medium_risk" as const,
  riskCount: 2,
  config: {
    contractType: "general" as const,
    perspective: "neutral" as const,
    focusAreas: ["breach", "amount"],
  },
  result: {
    elements: {
      party_a: "甲方",
      party_b: "乙方",
      contract_type: "服务合同",
      subject: "服务内容",
      amount: "100000",
      start_date: "2024-01-01",
      end_date: "2024-12-31",
      jurisdiction: "上海",
      key_obligations: ["按期付款"],
    },
    risks: [
      {
        severity: "medium" as const,
        category: "违约责任",
        clause_reference: "第 10 条",
        description: "违约责任不对等",
        suggestion: "补充双向违约责任",
      },
    ],
    summary: {
      overall_assessment: "medium_risk" as const,
      summary: "存在若干中等级风险。",
      top_priorities: ["补充违约责任"],
    },
  },
}

describe("contract-review-history", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("filters invalid records when reading the history index", async () => {
    mocks.readFile.mockResolvedValue(JSON.stringify({
      records: [
        SAMPLE_RECORD,
        { id: 123, contractFilePath: null, result: null },
      ],
    }))

    await expect(readContractReviewHistory("/cases/demo")).resolves.toEqual({
      records: [SAMPLE_RECORD],
    })
  })

  it("appends a new record and writes the index file", async () => {
    mocks.readFile.mockResolvedValue(JSON.stringify({ records: [SAMPLE_RECORD] }))

    const nextRecord = {
      ...SAMPLE_RECORD,
      id: "review-2",
      reviewedAt: "2024-01-02T00:00:00.000Z",
    }

    await appendContractReviewRecord("/cases/demo", nextRecord)

    expect(mocks.createDirectory).toHaveBeenCalledWith("/cases/demo/.zhenguo")
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/contract-review-index.json",
      expect.any(String),
    )

    const [, content] = mocks.writeFile.mock.calls[0]
    expect(JSON.parse(content)).toEqual({
      records: [SAMPLE_RECORD, nextRecord],
    })
  })

  it("deletes a record by id and writes the filtered index", async () => {
    const anotherRecord = {
      ...SAMPLE_RECORD,
      id: "review-2",
      contractFileName: "materials/another.pdf",
    }
    mocks.readFile.mockResolvedValue(JSON.stringify({ records: [SAMPLE_RECORD, anotherRecord] }))

    await deleteContractReviewRecord("/cases/demo", "review-1")

    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/contract-review-index.json",
      expect.any(String),
    )

    const [, content] = mocks.writeFile.mock.calls[0]
    expect(JSON.parse(content)).toEqual({
      records: [anotherRecord],
    })
  })
})
