import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FileNode } from "@/types/case"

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
  createCase,
  ensureCaseSubdirs,
  getPdfFileInfo,
  openCase,
  readPdfFileBytes,
  readPdfFileRange,
  updateCaseMetadata,
  writeCaseFile,
  writeCaseFileBytes,
  writeCaseFileIfFingerprint,
} from "@/commands/fs"

function dir(name: string, parent = "/cases/demo"): FileNode {
  return {
    name,
    path: `${parent}/${name}`,
    is_dir: true,
  }
}

describe("commands/fs openCase", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it("opens a case with metadata", async () => {
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "authorize_external_path") {
        return undefined
      }
      if (command === "authorize_case_assets") {
        return undefined
      }

      if (command === "list_directory") {
        return [dir("drafts"), dir("evidence")]
      }

      if (command === "read_file") {
        return JSON.stringify({
          name: "合同纠纷",
          case_number: "(2026)沪0101民初1号",
          case_type: "合同纠纷",
          created_at: "2026-05-14T00:00:00.000Z",
          updated_at: "2026-05-14T00:00:00.000Z",
          version: 1,
        })
      }

      throw new Error(`Unexpected command: ${command}`)
    })

    await expect(openCase("E:\\cases\\demo\\")).resolves.toEqual({
      name: "合同纠纷",
      path: "E:/cases/demo",
      caseNumber: "(2026)沪0101民初1号",
      caseType: "合同纠纷",
      createdAt: "2026-05-14T00:00:00.000Z",
    })
  })

  it("opens a legacy workspace when system directories already exist", async () => {
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "authorize_external_path") {
        return undefined
      }
      if (command === "authorize_case_assets") {
        return undefined
      }

      if (command === "list_directory") {
        return [dir("drafts"), dir("evidence"), dir("materials")]
      }

      if (command === "read_file") {
        throw new Error("missing metadata")
      }

      throw new Error(`Unexpected command: ${command}`)
    })

    const targetCase = await openCase("E:/cases/demo")

    expect(targetCase).toMatchObject({
      name: "demo",
      path: "E:/cases/demo",
    })
    expect(targetCase.createdAt).toEqual(expect.any(String))
  })

  it("rejects a parent directory that merely contains a case workspace", async () => {
    mocks.invoke.mockImplementation(async (command: string, args: { path: string }) => {
      if (command === "authorize_external_path") {
        return undefined
      }
      if (command === "list_directory") {
        return [dir("demo", args.path)]
      }

      if (command === "read_file") {
        throw new Error("missing metadata")
      }

      throw new Error(`Unexpected command: ${command}`)
    })

    await expect(openCase("E:/cases")).rejects.toThrow("所选目录不是猫头鹰案件目录")
  })

  it("does not fall back to a legacy workspace when case metadata is damaged", async () => {
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "authorize_external_path") {
        return undefined
      }
      if (command === "list_directory") {
        return [dir("drafts"), dir("evidence")]
      }

      if (command === "read_file") {
        return "{ damaged json"
      }

      throw new Error(`Unexpected command: ${command}`)
    })

    await expect(openCase("E:/cases/demo")).rejects.toThrow("案件元数据无法解析")
    expect(mocks.invoke).not.toHaveBeenCalledWith("authorize_case_assets", expect.anything())
  })
})

describe("commands/fs createCase", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("uses Tauri camelCase arguments and authorizes the created case", async () => {
    const createdCase = {
      name: "合同纠纷",
      path: "\\\\?\\E:\\cases\\合同纠纷",
      caseNumber: "(2026)沪0101民初1号",
      caseType: "合同纠纷",
      createdAt: "2026-07-20T00:00:00.000Z",
    }
    mocks.invoke
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(createdCase)
      .mockResolvedValueOnce(undefined)

    await expect(createCase(
      "E:/cases",
      "合同纠纷",
      "(2026)沪0101民初1号",
      "合同纠纷",
    )).resolves.toEqual({
      ...createdCase,
      path: "E:/cases/合同纠纷",
    })

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "authorize_external_path", {
      path: "E:/cases",
      access: "readWrite",
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "create_case", {
      parentDir: "E:/cases",
      name: "合同纠纷",
      caseNumber: "(2026)沪0101民初1号",
      caseType: "合同纠纷",
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(3, "authorize_case_assets", {
      casePath: "E:/cases/合同纠纷",
    })
  })
})

describe("commands/fs updateCaseMetadata", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-07-24T08:00:00.000Z"))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("updates case number and type while preserving identity metadata", async () => {
    mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command === "read_file") {
        return JSON.stringify({
          name: "demo 测试案件",
          case_number: "旧案号",
          case_type: "旧案由",
          created_at: "2026-04-22T09:37:22.357Z",
          updated_at: "2026-04-26T16:03:35.264Z",
          version: 4,
        })
      }

      if (command === "write_case_file") {
        const metadata = JSON.parse(String(args.contents))
        expect(args).toMatchObject({
          casePath: "F:/mycase/demo 测试案件",
          path: "F:/mycase/demo 测试案件/.zhenguo/case.json",
          overwrite: true,
        })
        expect(metadata).toEqual({
          name: "demo 测试案件",
          case_number: "(2026)沪0101民初1号",
          case_type: "离婚纠纷",
          created_at: "2026-04-22T09:37:22.357Z",
          updated_at: "2026-07-24T08:00:00.000Z",
          version: 5,
        })
        return undefined
      }

      throw new Error(`Unexpected command: ${command}`)
    })

    await expect(updateCaseMetadata("F:\\mycase\\demo 测试案件\\", {
      caseNumber: "  (2026)沪0101民初1号  ",
      caseType: "  离婚纠纷  ",
    })).resolves.toEqual({
      name: "demo 测试案件",
      path: "F:/mycase/demo 测试案件",
      caseNumber: "(2026)沪0101民初1号",
      caseType: "离婚纠纷",
      createdAt: "2026-04-22T09:37:22.357Z",
    })
  })
})

describe("commands/fs ensureCaseSubdirs", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.invoke.mockResolvedValue(undefined)
  })

  it("creates timeline for new and existing cases without changing legacy markers", async () => {
    await ensureCaseSubdirs("E:/cases/demo")

    expect(mocks.invoke).toHaveBeenCalledWith("create_directory", {
      path: "E:/cases/demo/timeline",
    })
    expect(mocks.invoke).toHaveBeenCalledWith("create_directory", {
      path: "E:/cases/demo/.zhenguo",
    })
  })
})

describe("commands/fs PDF bytes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("normalizes a raw IPC ArrayBuffer to Uint8Array", async () => {
    mocks.invoke.mockResolvedValueOnce(Uint8Array.from([37, 80, 68, 70, 45]).buffer)

    await expect(readPdfFileBytes("/cases/demo/evidence/a.pdf")).resolves.toEqual(
      Uint8Array.from([37, 80, 68, 70, 45]),
    )
    expect(mocks.invoke).toHaveBeenCalledWith("read_pdf_file_bytes", {
      path: "/cases/demo/evidence/a.pdf",
    })
  })

  it("normalizes the JSON-array fallback used by non-raw IPC mocks", async () => {
    mocks.invoke.mockResolvedValueOnce([37, 80, 68, 70, 45])

    await expect(readPdfFileBytes("C:/cases/demo/evidence/a.pdf")).resolves.toEqual(
      Uint8Array.from([37, 80, 68, 70, 45]),
    )
  })

  it("normalizes a Uint8Array returned by WebKit raw IPC", async () => {
    mocks.invoke.mockResolvedValueOnce(Uint8Array.from([37, 80, 68, 70, 45]))

    await expect(readPdfFileBytes("/cases/demo/.zhenguo/catalog.pdf")).resolves.toEqual(
      Uint8Array.from([37, 80, 68, 70, 45]),
    )
  })

  it("rejects an unexpected raw IPC response instead of passing empty data to PDF.js", async () => {
    mocks.invoke.mockResolvedValueOnce({})

    await expect(readPdfFileBytes("/cases/demo/.zhenguo/catalog.pdf")).rejects.toThrow(
      "无法识别的数据类型",
    )
  })

  it("reads PDF metadata and byte ranges without requiring a PDF header in every chunk", async () => {
    mocks.invoke
      .mockResolvedValueOnce({ sizeBytes: 344_059_572 })
      .mockResolvedValueOnce(Uint8Array.from([1, 2, 3, 4]).buffer)

    await expect(getPdfFileInfo("/cases/demo/evidence/large.pdf")).resolves.toEqual({
      sizeBytes: 344_059_572,
    })
    await expect(readPdfFileRange("/cases/demo/evidence/large.pdf", 1024, 4)).resolves.toEqual(
      Uint8Array.from([1, 2, 3, 4]),
    )
    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "get_pdf_file_info", {
      path: "/cases/demo/evidence/large.pdf",
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "read_pdf_file_range", {
      path: "/cases/demo/evidence/large.pdf",
      offset: 1024,
      length: 4,
    })
  })
})

describe("commands/fs case writes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("uses Tauri camelCase arguments for case-scoped write commands", async () => {
    const fingerprint = {
      sizeBytes: 12,
      modifiedNs: "123",
      sha256: "abc",
    }
    mocks.invoke.mockResolvedValue(undefined)

    await writeCaseFile("/cases/demo", "/cases/demo/drafts/a.md", "正文", true)
    await writeCaseFileIfFingerprint(
      "/cases/demo",
      "/cases/demo/drafts/a.md",
      "更新正文",
      fingerprint,
    )
    await writeCaseFileBytes("/cases/demo", "/cases/demo/drafts/a.docx", "encoded", true)

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "write_case_file", {
      casePath: "/cases/demo",
      path: "/cases/demo/drafts/a.md",
      contents: "正文",
      overwrite: true,
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "write_case_file_if_fingerprint", {
      casePath: "/cases/demo",
      path: "/cases/demo/drafts/a.md",
      contents: "更新正文",
      expected: fingerprint,
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(3, "write_case_file_bytes", {
      casePath: "/cases/demo",
      path: "/cases/demo/drafts/a.docx",
      data: "encoded",
      overwrite: true,
    })
  })
})

describe("commands/fs search IPC contract", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listen.mockResolvedValue(vi.fn())
    mocks.invoke.mockResolvedValue({ results: [], truncated: false })
  })

  it("sends the camelCase requestId expected by Tauri search cancellation", async () => {
    const { cancelSearchRequest } = await import("@/commands/fs")
    await cancelSearchRequest("abc")

    expect(mocks.invoke).toHaveBeenCalledWith("cancel_search_request", { requestId: "abc" })
  })

  it("sends camelCase keys so optional search parameters actually reach the backend", async () => {
    const { searchInDirectory } = await import("@/commands/fs")
    await searchInDirectory("/cases/demo", "合同", true, 20, "/cases/demo", {
      signal: new AbortController().signal,
    })

    expect(mocks.invoke).toHaveBeenCalledWith("search_in_directory", expect.objectContaining({
      caseSensitive: true,
      maxResults: 20,
      casePath: "/cases/demo",
      requestId: expect.stringMatching(/^search-/),
    }))
    for (const [, payload] of mocks.invoke.mock.calls) {
      if (!payload || typeof payload !== "object") continue
      expect(Object.keys(payload).every((key) => !key.includes("_"))).toBe(true)
    }
  })
})
