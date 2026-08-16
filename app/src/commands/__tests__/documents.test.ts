import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
}))

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}))

vi.mock("@tauri-apps/api/event", () => ({
  listen: mocks.listen,
}))

import {
  buildEvidenceCatalogPdf,
  buildEvidencePrintPdf,
  cancelDocumentRead,
  getPdfPageCount,
  readDocumentAsMarkdown,
  readPdfPagesAsMarkdown,
} from "@/commands/documents"

describe("document commands", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listen.mockResolvedValue(vi.fn())
    mocks.invoke.mockResolvedValue(undefined)
  })

  it("sends the camelCase requestId expected by Tauri cancellation", async () => {
    await cancelDocumentRead("abc")

    expect(mocks.invoke).toHaveBeenCalledWith("cancel_document_read", { requestId: "abc" })
  })

  it("keeps every document IPC payload key in camelCase", async () => {
    mocks.invoke.mockResolvedValue({
      markdown: "",
      usedOcr: false,
      complete: true,
      warnings: [],
    })

    await readDocumentAsMarkdown("/cases/demo/a.pdf")
    await readPdfPagesAsMarkdown("/cases/demo/a.pdf", undefined, {
      startPage: 1,
      endPage: 2,
    })
    await cancelDocumentRead("request-1")
    await getPdfPageCount("/cases/demo/a.pdf")
    await buildEvidencePrintPdf(["/cases/demo/a.pdf"], "/cases/demo/output.pdf")
    await buildEvidenceCatalogPdf({ groups: [], updatedAt: "2026-08-14T00:00:00.000Z" }, "/cases/demo/catalog.pdf")

    for (const [, payload] of mocks.invoke.mock.calls) {
      if (!payload || typeof payload !== "object") continue
      expect(Object.keys(payload).every((key) => !key.includes("_"))).toBe(true)
    }
  })

  it("passes an explicit PDF page completeness contract to Rust", async () => {
    mocks.invoke.mockResolvedValue({
      markdown: "",
      usedOcr: false,
      complete: true,
      warnings: [],
    })

    await readPdfPagesAsMarkdown("/cases/demo/a.pdf", undefined, {
      startPage: 1,
      endPage: 2,
    })
    await readPdfPagesAsMarkdown("/cases/demo/a.pdf", undefined, {
      startPage: 3,
      endPage: 4,
      completeness: "required",
    })

    expect(mocks.invoke).toHaveBeenNthCalledWith(
      1,
      "read_pdf_pages_as_markdown",
      expect.objectContaining({ completeness: "best_effort" }),
    )
    expect(mocks.invoke).toHaveBeenNthCalledWith(
      2,
      "read_pdf_pages_as_markdown",
      expect.objectContaining({ completeness: "required" }),
    )
  })
})
