import { describe, expect, it } from "vitest"

import {
  buildSystemMessages,
  formatToolPreparingStatusLabel,
  formatToolStatusLabel,
  isCurrentChatRequest,
  MANUAL_STOP_NOTICE,
  MANUAL_STOP_TOOL_ERROR,
  shouldApplyChatRequestUpdate,
} from "@/lib/use-chat-send"

describe("use-chat-send helpers", () => {
  it("keeps legal-practice boundaries in the base system prompt", async () => {
    const [systemMessage] = await buildSystemMessages({ currentCase: null })

    expect(systemMessage?.role).toBe("system")
    expect(systemMessage?.content).toContain("面向律师和法律从业者")
    expect(systemMessage?.content).toContain("当前案件、案件材料、证据、事实时间线、合同审查、文书起草和办案策略")
    expect(systemMessage?.content).toContain("材料载明事实")
    expect(systemMessage?.content).toContain("基于材料的分析/推断")
    expect(systemMessage?.content).toContain("材料名称或相对路径")
    expect(systemMessage?.content).toContain("需由律师复核后使用")
    expect(systemMessage?.content).toContain("明显偏离当前案件或法律工作场景")
    expect(systemMessage?.content).toContain("write_text_file")
    expect(systemMessage?.content).toContain("run_contract_review")
    expect(systemMessage?.content).toContain("不要误用 run_contract_review")
    expect(systemMessage?.content).toContain("run_timeline_extraction")
    expect(systemMessage?.content).toContain("不要误用 run_timeline_extraction")
    expect(systemMessage?.content).toContain("VIP_REQUIRED")
    expect(systemMessage?.content).toContain("PERMISSION_DENIED")
  })

  it("formats read_file status with the target filename", () => {
    expect(
      formatToolStatusLabel(
        "read_file",
        JSON.stringify({ path: "/cases/demo/materials/contracts/合同.pdf" }),
      ),
    ).toBe("正在读取 合同.pdf")
  })

  it("formats list_directory and search_in_directory with directory names", () => {
    expect(
      formatToolStatusLabel(
        "list_directory",
        JSON.stringify({ path: "/cases/demo/materials/contracts/" }),
      ),
    ).toBe("正在列出 contracts")

    expect(
      formatToolStatusLabel(
        "search_in_directory",
        JSON.stringify({ path: "/cases/demo/materials/evidence" }),
      ),
    ).toBe("正在搜索 evidence")
  })

  it("falls back to generic labels when arguments cannot be parsed", () => {
    expect(formatToolStatusLabel("read_file", "{")).toBe("正在读取文件")
    expect(formatToolStatusLabel("list_directory", JSON.stringify({ query: "付款" }))).toBe(
      "正在列出目录",
    )
    expect(formatToolStatusLabel("unknown_tool", "{}")).toBe("正在 unknown_tool")
  })

  it("formats early tool preparation labels", () => {
    expect(
      formatToolPreparingStatusLabel(
        "read_file",
        JSON.stringify({ path: "/cases/demo/materials/合同.pdf" }),
      ),
    ).toBe("正在准备读取 合同.pdf")

    expect(formatToolPreparingStatusLabel("search_in_directory", "{}")).toBe("正在准备搜索")
  })

  it("formats contract review tool labels", () => {
    const args = JSON.stringify({ path: "/cases/demo/materials/合同.docx" })

    expect(formatToolStatusLabel("run_contract_review", args)).toBe("正在审查 合同.docx")
    expect(formatToolPreparingStatusLabel("run_contract_review", args)).toBe("正在准备审查 合同.docx")
  })

  it("formats timeline extraction tool labels", () => {
    const args = JSON.stringify({ path: "/cases/demo/materials/笔录.docx" })

    expect(formatToolStatusLabel("run_timeline_extraction", args)).toBe("正在提取 笔录.docx 的时间线")
    expect(formatToolPreparingStatusLabel("run_timeline_extraction", args)).toBe(
      "正在准备提取 笔录.docx 的时间线",
    )
  })

  it("uses explicit stop texts for manual cancellation", () => {
    expect(MANUAL_STOP_TOOL_ERROR).toBe("aborted")
    expect(MANUAL_STOP_NOTICE).toBe("已停止生成。当前请求未继续执行。")
  })

  it("does not allow stale or aborted requests to update streaming UI", () => {
    expect(isCurrentChatRequest(2, 2)).toBe(true)
    expect(isCurrentChatRequest(1, 2)).toBe(false)
    expect(shouldApplyChatRequestUpdate(2, 2, false)).toBe(true)
    expect(shouldApplyChatRequestUpdate(1, 2, false)).toBe(false)
    expect(shouldApplyChatRequestUpdate(2, 2, true)).toBe(false)
  })
})
