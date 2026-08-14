import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  authorizeExternalPath: vi.fn(),
  copyFile: vi.fn(),
  fileExists: vi.fn(),
  getFileFingerprint: vi.fn(),
  getPdfPageCount: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  authorizeExternalPath: mocks.authorizeExternalPath,
  copyFile: mocks.copyFile,
  fileExists: mocks.fileExists,
  getFileFingerprint: mocks.getFileFingerprint,
}))

vi.mock("@/commands/documents", () => ({
  getPdfPageCount: mocks.getPdfPageCount,
}))

import {
  buildEvidencePdfExportBaseName,
  copyEvidencePdfVerified,
  exportEvidencePdfToCaseExports,
  isEvidencePdfReusable,
} from "@/lib/evidence-pdf-export"

describe("evidence PDF export", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.authorizeExternalPath.mockResolvedValue(undefined)
  })

  it("uses a second-level timestamp so the newest export is identifiable", () => {
    const now = new Date(2026, 6, 23, 19, 5, 7)
    expect(buildEvidencePdfExportBaseName("evidence-book-print", now)).toBe(
      "evidence-book-print-2026-07-23-190507",
    )
    expect(buildEvidencePdfExportBaseName("evidence-book-catalog", now)).toBe(
      "evidence-book-catalog-2026-07-23-190507",
    )
  })

  it("reuses a generated PDF only while its preview and page count are current", () => {
    expect(isEvidencePdfReusable({
      previewNeedsRefresh: false,
      cachedPages: 59,
      actualPages: 59,
    })).toBe(true)
    expect(isEvidencePdfReusable({
      previewNeedsRefresh: true,
      cachedPages: 59,
      actualPages: 59,
    })).toBe(false)
    expect(isEvidencePdfReusable({
      previewNeedsRefresh: false,
      cachedPages: 59,
      actualPages: 101,
    })).toBe(false)
  })

  it("copies the generated PDF to a unique exports path and verifies it", async () => {
    mocks.fileExists
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
    mocks.copyFile.mockResolvedValue(undefined)
    mocks.getFileFingerprint
      .mockResolvedValueOnce({ sizeBytes: 1234, modifiedNs: "1", sha256: "same-hash" })
      .mockResolvedValueOnce({ sizeBytes: 1234, modifiedNs: "2", sha256: "same-hash" })
    mocks.getPdfPageCount.mockResolvedValue(59)

    await expect(exportEvidencePdfToCaseExports({
      casePath: "F:/mycase/demo",
      sourcePath: "F:/mycase/demo/.zhenguo/evidence-book-print.pdf",
      expectedPages: 59,
      baseName: "evidence-book-print-2026-07-23-190507",
      documentLabel: "装册 PDF",
    })).resolves.toEqual({
      destinationPath: "F:/mycase/demo/exports/evidence-book-print-2026-07-23-190507-2.pdf",
      totalPages: 59,
    })

    expect(mocks.copyFile).toHaveBeenCalledWith(
      "F:/mycase/demo/.zhenguo/evidence-book-print.pdf",
      "F:/mycase/demo/exports/evidence-book-print-2026-07-23-190507-2.pdf",
    )
  })

  it("rejects an export whose content or page count differs from the generated PDF", async () => {
    mocks.copyFile.mockResolvedValue(undefined)
    mocks.getFileFingerprint
      .mockResolvedValueOnce({ sizeBytes: 1234, modifiedNs: "1", sha256: "source-hash" })
      .mockResolvedValueOnce({ sizeBytes: 5678, modifiedNs: "2", sha256: "different-hash" })
    mocks.getPdfPageCount.mockResolvedValue(101)

    await expect(copyEvidencePdfVerified({
      sourcePath: "F:/mycase/demo/.zhenguo/evidence-book-print.pdf",
      destinationPath: "F:/mycase/demo/exports/latest.pdf",
      expectedPages: 59,
      documentLabel: "装册 PDF",
    })).rejects.toThrow("导出的“装册 PDF”与当前最新文件不一致")
  })
})
