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
  }
})

vi.mock("@/commands/fs", () => ({
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
  deleteFile: mocks.deleteFile,
  listDirectory: vi.fn(async () => []),
  authorizeExternalPath: vi.fn(async () => {}),
}))
vi.mock("@tauri-apps/api/path", () => ({ appDataDir: vi.fn(async () => "/app-data") }))

import { readMemoryTool } from "@/lib/ai-tools/read-memory"
import { writeMemoryTool } from "@/lib/ai-tools/write-memory"
import { resetMemoryStoreForTests } from "@/lib/memory-store"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"

const currentCase = {
  name: "demo",
  path: "/cases/demo",
  createdAt: "2026-07-01T00:00:00.000Z",
}

const context = {
  casePath: currentCase.path,
  userId: 7,
  authGeneration: 9,
  conversationId: "conv",
  messageId: "msg",
}

describe("AI direct Markdown memory maintenance", () => {
  beforeEach(() => {
    mocks.files.clear()
    vi.clearAllMocks()
    resetMemoryStoreForTests()
    useAppStore.setState({ currentCase, dataVersion: 0 })
    useAuthStore.setState({
      generation: 9,
      status: "authenticated",
      user: { id: 7, email: "lawyer@example.com", username: "lawyer" },
    })
  })

  it("reads the complete file and writes it directly with a user-notice artifact", async () => {
    const read = JSON.parse(await readMemoryTool.execute({ scope: "case" }, context)) as { revision: string }
    const result = JSON.parse(await writeMemoryTool.execute({
      scope: "case",
      content: "# 案件记忆\n\n本案核心事实",
      base_revision: read.revision,
      summary: "补充了本案核心事实",
    }, context)) as { status: string; summary: string; revision: string }

    expect(result).toMatchObject({ status: "updated", summary: "补充了本案核心事实" })
    expect(result.revision).not.toBe("empty")
    expect(mocks.files.get("/cases/demo/.zhenguo/memory.md")).toContain("本案核心事实")
  })

  it("refuses to overwrite a newer document revision", async () => {
    const read = JSON.parse(await readMemoryTool.execute({ scope: "global" }, context)) as { revision: string }
    await writeMemoryTool.execute({
      scope: "global",
      content: "用户偏好第一版",
      base_revision: read.revision,
      summary: "记录偏好",
    }, context)

    await expect(writeMemoryTool.execute({
      scope: "global",
      content: "过期覆盖",
      base_revision: read.revision,
      summary: "过期修改",
    }, context)).rejects.toThrow("记忆文件已被修改")
  })

  it("rejects a write after the account scope changes", async () => {
    const read = JSON.parse(await readMemoryTool.execute({ scope: "global" }, context)) as { revision: string }
    useAuthStore.setState({ generation: 10, user: { id: 8, email: "other@example.com", username: "other" } })

    await expect(writeMemoryTool.execute({
      scope: "global",
      content: "不应写入",
      base_revision: read.revision,
      summary: "错误账号写入",
    }, context)).rejects.toThrow("登录账号已切换")
    expect(mocks.files.has("/app-data/memory/users/7/memory.md")).toBe(false)
  })
})
