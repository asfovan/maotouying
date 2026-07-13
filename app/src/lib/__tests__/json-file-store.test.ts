import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}))

import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"

describe("json-file-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("uses the fallback only when the file is missing", async () => {
    mocks.readFile.mockRejectedValue(new Error("FILE_NOT_FOUND: missing"))

    await expect(readJsonFile("E:\\cases\\demo\\data.json", { items: [] }))
      .resolves.toEqual({ items: [] })
  })

  it("does not hide permission failures as empty data", async () => {
    mocks.readFile.mockRejectedValue(new Error("PERMISSION_DENIED: access denied"))

    await expect(readJsonFile("/cases/demo/data.json", { items: [] }))
      .rejects.toThrow("PERMISSION_DENIED")
  })

  it("classifies damaged JSON without overwriting the source", async () => {
    mocks.readFile.mockResolvedValue("{ damaged")

    await expect(readJsonFile("/cases/demo/data.json", { items: [] }))
      .rejects.toMatchObject({ code: "JSON_PARSE" })
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it("normalizes paths and serializes JSON through the shared writer", async () => {
    mocks.writeFile.mockResolvedValue(undefined)

    await writeJsonFile("E:\\cases\\demo\\data.json", { ok: true })

    expect(mocks.writeFile).toHaveBeenCalledWith(
      "E:/cases/demo/data.json",
      "{\n  \"ok\": true\n}",
    )
  })
})
