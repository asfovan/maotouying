import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }))

import { scanOcrDirectoryStats } from "@/commands/ocr"

describe("commands/ocr", () => {
  beforeEach(() => vi.clearAllMocks())

  it("passes the case scope and cache compatibility expectation to Rust", async () => {
    const result = {
      totalFiles: 5,
      incrementalFiles: 2,
      cachedFiles: 3,
      staleCacheFiles: 1,
      durationMs: 8,
    }
    mocks.invoke.mockResolvedValue(result)

    await expect(scanOcrDirectoryStats(
      "E:/cases/demo",
      "E:/cases/demo/materials",
      { ocrBackends: ["glm:glm-ocr", "baidu:document_parse"] },
    )).resolves.toEqual(result)

    expect(mocks.invoke).toHaveBeenCalledWith("scan_ocr_directory_stats", {
      casePath: "E:/cases/demo",
      targetDir: "E:/cases/demo/materials",
      ocrBackends: ["glm:glm-ocr", "baidu:document_parse"],
      ocrModel: undefined,
    })
  })
})
