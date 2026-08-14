import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const files = new Map<string, string>()
  return {
    files,
    readFile: vi.fn(async (path: string) => {
      const value = files.get(path)
      if (value === undefined) throw new Error("FILE_NOT_FOUND: not found")
      return value
    }),
    writeFile: vi.fn(async (path: string, value: string) => { files.set(path, value) }),
    deleteFile: vi.fn(async (path: string) => {
      if (!files.delete(path)) throw new Error("FILE_NOT_FOUND: not found")
    }),
    authorizeExternalPath: vi.fn(async () => {}),
  }
})

vi.mock("@/commands/fs", () => ({
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
  deleteFile: mocks.deleteFile,
  authorizeExternalPath: mocks.authorizeExternalPath,
}))
vi.mock("@tauri-apps/api/path", () => ({ appDataDir: vi.fn(async () => "/app-data") }))

import {
  appendMemory,
  EMPTY_MEMORY_REVISION,
  readCaseMemory,
  readGlobalMemory,
  resetMemoryStoreForTests,
  StaleMemoryRevisionError,
  writeMemory,
} from "@/lib/memory-store"

describe("Markdown memory persistence", () => {
  beforeEach(() => {
    mocks.files.clear()
    vi.clearAllMocks()
    resetMemoryStoreForTests()
  })

  it("deletes the legacy case JSON without migrating its content", async () => {
    const legacyPath = "/cases/demo/.zhenguo/memory.json"
    mocks.files.set(legacyPath, JSON.stringify({ items: [{ content: "旧内容" }] }))

    await expect(readCaseMemory("/cases/demo")).resolves.toMatchObject({
      path: "/cases/demo/.zhenguo/memory.md",
      content: "",
      revision: EMPTY_MEMORY_REVISION,
    })
    expect(mocks.files.has(legacyPath)).toBe(false)
  })

  it("writes the complete case Markdown file and refuses a stale overwrite", async () => {
    const target = { scope: "case" as const, casePath: "/cases/demo" }
    const initial = await readCaseMemory("/cases/demo")
    const first = await writeMemory(target, "# 案件记忆\n\n第一版\n", initial.revision)

    expect(mocks.files.get("/cases/demo/.zhenguo/memory.md")).toBe("# 案件记忆\n\n第一版\n")
    await expect(writeMemory(target, "第二版", initial.revision)).rejects.toBeInstanceOf(StaleMemoryRevisionError)
    expect((await readCaseMemory("/cases/demo")).revision).toBe(first.document.revision)
  })

  it("keeps global Markdown files isolated by user id", async () => {
    const userOne = await readGlobalMemory(1)
    const userTwo = await readGlobalMemory(2)
    await writeMemory({ scope: "global", userId: 1 }, "账号一", userOne.revision)
    await writeMemory({ scope: "global", userId: 2 }, "账号二", userTwo.revision)

    expect(mocks.files.get("/app-data/memory/users/1/memory.md")).toBe("账号一")
    expect(mocks.files.get("/app-data/memory/users/2/memory.md")).toBe("账号二")
  })

  it("appends user-selected content to the latest document", async () => {
    const target = { scope: "case" as const, casePath: "/cases/demo" }
    await appendMemory(target, "第一段")
    await appendMemory(target, "第二段")
    expect((await readCaseMemory("/cases/demo")).content).toBe("第一段\n\n---\n\n第二段\n")
  })
})

describe("global memory authorization", () => {
  it("authorizes the app-data memory root once so reads are not rejected as out-of-case", async () => {
    const store = await import("@/lib/memory-store")
    store.resetGlobalMemoryAuthorizationForTests()
    mocks.authorizeExternalPath.mockClear()

    await store.getGlobalMemoryFilePath(7)
    await store.getGlobalMemoryFilePath(7)
    await store.getGlobalMemoryFilePath(9)

    expect(mocks.authorizeExternalPath).toHaveBeenCalledTimes(1)
    expect(mocks.authorizeExternalPath).toHaveBeenCalledWith("/app-data/memory", "readWrite")
  })
})
