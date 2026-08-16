import { describe, expect, it } from "vitest"
import {
  getRenderableDocumentCoverage,
  mergeDocumentCoverage,
  normalizeDocumentCoverageSummaries,
} from "@/lib/document-coverage"
import { inferToolOutcome } from "@/lib/ai-tool-outcome"

describe("document coverage", () => {
  it("merges adjacent read windows and keeps partial coverage visible", () => {
    let coverage = mergeDocumentCoverage([], {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 809,
      coveredPageRanges: [{ startPage: 1, endPage: 20 }],
    })
    coverage = mergeDocumentCoverage(coverage, {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 809,
      coveredPageRanges: [{ startPage: 21, endPage: 40 }],
    })

    expect(getRenderableDocumentCoverage(coverage)).toMatchObject([{
      totalPages: 809,
      coveredPageRanges: [{ startPage: 1, endPage: 40 }],
      coveredByteRanges: [],
    }])
  })

  it("keeps a fully covered document visible when the run resumed an earlier task", () => {
    const coverage = mergeDocumentCoverage([], {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/短文.pdf",
      totalPages: 5,
      coveredPageRanges: [{ startPage: 1, endPage: 5 }],
      diagnostics: {
        resumedTaskId: "batch-3bdb0a52",
        resumedAnalysedWindows: 1,
        resumedAnalysedPages: 3,
        checkpointHitPages: 5,
        requestedPages: 5,
        ocrBatchTasks: 0,
      },
    })

    expect(getRenderableDocumentCoverage(coverage)).toMatchObject([{
      reuse: {
        resumedTaskId: "batch-3bdb0a52",
        analysedWindows: 1,
        analysedPages: 3,
        checkpointHitPages: 5,
        requestedPages: 5,
        ocrBatchTasks: 0,
      },
    }])
  })

  it("hides a fully covered document to avoid permanent UI noise", () => {
    const coverage = mergeDocumentCoverage([], {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/短文.pdf",
      totalPages: 5,
      coveredPageRanges: [{ startPage: 1, endPage: 5 }],
    })

    expect(getRenderableDocumentCoverage(coverage)).toEqual([])
  })

  it("renders partial byte coverage for ordinary large text files", () => {
    const coverage = mergeDocumentCoverage([], {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/长文本.txt",
      startByte: 0,
      endByte: 65_536,
      totalBytes: 200_000,
      payloadComplete: false,
    })

    expect(getRenderableDocumentCoverage(coverage)).toMatchObject([{
      path: "/cases/demo/materials/长文本.txt",
      totalBytes: 200_000,
      coveredByteRanges: [{ startByte: 0, endByte: 65_536 }],
    }])
  })

  it("removes a missing page once a later read completes it", () => {
    let coverage = mergeDocumentCoverage([], {
      status: "partial",
      recoveryAction: "preprocess_then_resume",
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 3,
      coveredPageRanges: [{ startPage: 1, endPage: 1 }, { startPage: 3, endPage: 3 }],
      missingPages: [2],
    })
    coverage = mergeDocumentCoverage(coverage, {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 3,
      coveredPageRanges: [{ startPage: 2, endPage: 2 }],
    })

    expect(coverage[0]).toMatchObject({
      status: "completed",
      missingPages: [],
      coveredPageRanges: [{ startPage: 1, endPage: 3 }],
    })
    expect(getRenderableDocumentCoverage(coverage)).toEqual([])
  })

  it("credits zero pages when a legacy partial result has no parseable missing-page list", () => {
    const outcome = inferToolOutcome(
      "read_file",
      { path: "/cases/demo/materials/案卷.pdf" },
      [
        "[PDF 共 809 页，本次读取第 1-12 页]",
        "[正文提取状态：partial；缺失页：未明确。以下内容不得视为完整页段。]",
        "## 第 11 页\n\n正文",
      ].join("\n\n"),
    )

    expect(outcome).toMatchObject({
      status: "partial",
      completedPages: 0,
      coveredPageRanges: [],
    })
  })

  it("expands compact missing-page ranges before crediting legacy coverage", () => {
    const outcome = inferToolOutcome(
      "read_file",
      { path: "/cases/demo/materials/案卷.pdf" },
      [
        "[PDF 共 809 页，本次读取第 1-12 页]",
        "[正文提取状态：partial；缺失页：1-10、12。以下内容不得视为完整页段。]",
        "## 第 11 页\n\n正文",
      ].join("\n\n"),
    )

    expect(outcome).toMatchObject({
      status: "partial",
      completedPages: 1,
      coveredPageRanges: [{ startPage: 11, endPage: 11 }],
      missingPages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12],
    })
  })

  it("keeps payload truncation sticky across multiple page windows", () => {
    let coverage = mergeDocumentCoverage([], {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 809,
      coveredPageRanges: [{ startPage: 1, endPage: 20 }],
      payloadComplete: false,
    })
    coverage = mergeDocumentCoverage(coverage, {
      status: "completed",
      recoveryAction: "none",
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 809,
      coveredPageRanges: [{ startPage: 21, endPage: 40 }],
      payloadComplete: true,
    })

    expect(coverage[0]?.payloadComplete).toBe(false)
  })

  it("sanitizes malformed persisted coverage without inventing pages", () => {
    expect(normalizeDocumentCoverageSummaries([
      {
        path: " /cases/demo/materials/案卷.pdf ",
        totalPages: 10,
        status: "partial",
        coveredPageRanges: [
          { startPage: 1, endPage: 3 },
          { startPage: 9, endPage: 99 },
          { startPage: -1, endPage: 5 },
        ],
        missingPages: [2, 4, 11, Number.NaN],
      },
      { path: "", status: "completed", coveredPageRanges: [] },
    ])).toEqual([{
      path: "/cases/demo/materials/案卷.pdf",
      totalPages: 10,
      status: "partial",
      coveredPageRanges: [
        { startPage: 1, endPage: 3 },
        { startPage: 9, endPage: 10 },
      ],
      missingPages: [4],
      coveredByteRanges: [],
    }])
  })
})
