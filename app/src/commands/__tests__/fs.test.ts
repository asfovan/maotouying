import { beforeEach, describe, expect, it, vi } from "vitest"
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

import { openCase } from "@/commands/fs"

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
