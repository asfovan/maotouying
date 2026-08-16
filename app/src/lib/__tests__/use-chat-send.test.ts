import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"
import {
  buildSystemMessages,
  CHAT_SESSION_CANCELLED_MESSAGE,
  formatChatRequestFailure,
  formatToolPreparingStatusLabel,
  formatToolStatusLabel,
  isDirectDocumentDesensitizationRequest,
  isCurrentChatRequest,
  MANUAL_STOP_NOTICE,
  MANUAL_STOP_TOOL_ERROR,
  buildContextCompactedNotice,
  buildToolCallLimitNotice,
  consumeToolUserNotice,
  shouldApplyChatRequestUpdate,
  upsertTerminalDocumentCoveragePart,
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
    expect(systemMessage?.content).toContain("PERMISSION_DENIED")
    expect(systemMessage?.content).toContain("默认从 materials/ 开始按需")
    expect(systemMessage?.content).toContain("不要在每轮自动读取全部材料")
    expect(systemMessage?.content).toContain("write_memory")
    expect(systemMessage?.content).toContain("写入后应用会用聊天卡片告知用户")
    expect(systemMessage?.content).toContain("看一看所有内容")
    expect(systemMessage?.content).toContain("文档都写了些什么")
    expect(systemMessage?.content).toContain("体量很大而意图不明时先澄清")
    expect(systemMessage?.content).not.toContain("超过 100 页必须")
  })

  it("handles disabled timeline persistence as an ordinary prompt", async () => {
    const [systemMessage] = await buildSystemMessages({
      currentCase: null,
      timelineWriteAllowed: false,
    })

    expect(systemMessage?.content).toContain("按普通 Prompt 处理")
    expect(systemMessage?.content).toContain("直接在聊天中返回完整结果")
    expect(systemMessage?.content).toContain("可以读取 timeline/ 文件和已有时间线 JSON")
    expect(systemMessage?.content).not.toContain("不要误用 run_timeline_extraction")
  })

  it("does not add networking guidance for unsupported models even when preference is on", async () => {
    const [systemMessage] = await buildSystemMessages({
      currentCase: null,
      providerId: "anthropic",
      modelId: "claude-opus-4-8",
      webSearchEnabled: true,
    })

    expect(systemMessage?.content).not.toContain("用户已授权联网搜索")
    expect(systemMessage?.content).toContain("当前模型未启用联网搜索")
  })

  it("adds the correct networking guidance for native and application search models", async () => {
    const [openAiMessage] = await buildSystemMessages({
      currentCase: null,
      providerId: "openai",
      modelId: "gpt-5.6-luna",
      webSearchEnabled: true,
    })
    const [glmMessage] = await buildSystemMessages({
      currentCase: null,
      providerId: "glm",
      modelId: "glm-5.1",
      webSearchEnabled: true,
    })

    expect(openAiMessage?.content).toContain("模型自带的联网搜索功能")
    expect(openAiMessage?.content).not.toContain("web_search(query")
    expect(glmMessage?.content).toContain("web_search(query")
  })

  it("pins model identity to the current request instead of prior assistant claims", async () => {
    const [systemMessage] = await buildSystemMessages({
      currentCase: null,
      providerId: "deepseek",
      modelId: "deepseek-v4-flash",
    })

    expect(systemMessage?.content).toContain("当前供应商：DeepSeek（deepseek）")
    expect(systemMessage?.content).toContain("当前模型：deepseek-v4-flash")
    expect(systemMessage?.content).toContain("历史助手消息可能由其他模型生成")
    expect(systemMessage?.content).toContain("不得沿用历史消息里的模型自我介绍")
  })

  it("treats file references as the only readable material scope", async () => {
    const [systemMessage] = await buildSystemMessages({
      currentCase: null,
      mentions: [
        {
          title: "材料A.pdf",
          path: "/cases/demo/materials/材料A.pdf",
          kind: "file",
        },
        {
          title: "材料B.docx",
          path: "/cases/demo/materials/材料B.docx",
          kind: "file",
        },
      ],
    })

    expect(systemMessage?.content).toContain("唯一允许新增读取的案件材料范围")
    expect(systemMessage?.content).toContain("不得回退扫描 materials/")
    expect(systemMessage?.content).toContain("不要列目录、搜索目录或恢复历史结果")
    expect(systemMessage?.content).toContain("run_batch_analysis")
    expect(systemMessage?.content).toContain("scope=file")
    expect(systemMessage?.content).toContain("同一轮并行调用 read_file")
    expect(systemMessage?.content).toContain("先移除当前引用")
    expect(systemMessage?.content).toContain("write_docx_file")
  })

  it("allows folder references only within the referenced subtree", async () => {
    const [systemMessage] = await buildSystemMessages({
      currentCase: null,
      mentions: [{
        title: "合同材料",
        path: "/cases/demo/materials/contracts",
        kind: "directory",
      }],
    })

    expect(systemMessage?.content).toContain("被引用文件夹及其子树内")
    expect(systemMessage?.content).toContain("不得访问其父目录、兄弟目录")
    expect(systemMessage?.content).toContain("不得使用 scope=case")
  })

  it("deduplicates user-visible tool notices by key", () => {
    const emittedKeys = new Set<string>()
    const progress = {
      message: "OCR timeout",
      userNotice: {
        key: "pdf-ocr-timeout:/cases/demo/large.pdf",
        message: "请单独完成该文件的 OCR。",
      },
    }

    expect(consumeToolUserNotice(progress, emittedKeys)).toBe("请单独完成该文件的 OCR。")
    expect(consumeToolUserNotice(progress, emittedKeys)).toBeNull()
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
    expect(formatToolStatusLabel("unknown_tool", JSON.stringify({ path: "合同.pdf" }))).toBe(
      "正在执行工具：{\"path\":\"合同.pdf\"}",
    )
    expect(formatToolPreparingStatusLabel("unknown_tool", "{}")).toBe(
      "正在准备执行工具：{}",
    )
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

  it("routes explicit file desensitization requests to the dedicated workflow", () => {
    const mentions = [{
      title: "合同.pdf",
      path: "/cases/demo/materials/合同.pdf",
      kind: "file" as const,
    }]

    expect(isDirectDocumentDesensitizationRequest("请把这份合同脱敏", mentions)).toBe(true)
    expect(isDirectDocumentDesensitizationRequest("脱敏一下", mentions)).toBe(true)
    expect(isDirectDocumentDesensitizationRequest("请将 materials/合同.pdf 匿名化")).toBe(true)
  })

  it("keeps desensitization questions and configuration management as ordinary chat", () => {
    const mentions = [{
      title: "合同.pdf",
      path: "/cases/demo/materials/合同.pdf",
      kind: "file" as const,
    }]

    expect(isDirectDocumentDesensitizationRequest("什么是文档脱敏？", mentions)).toBe(false)
    expect(isDirectDocumentDesensitizationRequest("请解释如何进行文档脱敏", mentions)).toBe(false)
    expect(isDirectDocumentDesensitizationRequest("这个文件是否需要脱敏？", mentions)).toBe(false)
    expect(isDirectDocumentDesensitizationRequest("这个文件脱敏了吗？", mentions)).toBe(false)
    expect(isDirectDocumentDesensitizationRequest("帮我调整脱敏规则", mentions)).toBe(false)
    expect(isDirectDocumentDesensitizationRequest("请帮我总结这份合同", mentions)).toBe(false)
  })

  it("uses explicit stop texts for manual cancellation", () => {
    expect(MANUAL_STOP_TOOL_ERROR).toBe("aborted")
    expect(MANUAL_STOP_NOTICE).toBe("已停止生成。当前请求未继续执行。")
  })

  it("formats cancelled login as toast-only feedback", () => {
    const feedback = formatChatRequestFailure(new ApiError({
      status: 401,
      code: "SESSION_EXPIRED",
      message: "登录已过期,请重新登录",
    }))

    expect(feedback).toEqual({
      friendlyMessage: CHAT_SESSION_CANCELLED_MESSAGE,
      systemMessage: null,
      showToast: true,
    })
  })

  it("keeps normal chat failures as toast plus system feedback", () => {
    const feedback = formatChatRequestFailure(new Error("HTTP 503 upstream failed"))

    expect(feedback).toEqual({
      friendlyMessage: "LLM 服务暂时不可用,请稍后重试（上游返回：HTTP 503 · upstream failed）",
      systemMessage: "请求失败：LLM 服务暂时不可用,请稍后重试（上游返回：HTTP 503 · upstream failed）",
      showToast: true,
    })
  })

  it("records that a summarised context stands behind later conclusions", () => {
    const notice = buildContextCompactedNotice(12)

    expect(notice).toContain("第 12 批工具调用")
    expect(notice).toContain("摘要会损失细节")
    // A reviewer must know the originals are still there to check against.
    expect(notice).toContain("本地原始消息未删除")
  })

  it("explains the tool limit in plain terms, without internal jargon", () => {
    const notice = buildToolCallLimitNotice(30)

    expect(notice).toContain("30 批工具调用")
    expect(notice).toContain("可能未覆盖全部内容")
    // The limit counts rounds, and a round can dispatch several tools at once.
    expect(notice).not.toContain("30 次工具")
    // The old modal spoke in terms the reader had no way to act on.
    expect(notice).not.toContain("预算")
    expect(notice).not.toContain("taskId")
  })

  it("keeps remote key rotation failures out of toast", () => {
    const feedback = formatChatRequestFailure(new Error("API Key 已在其他设备更新,已自动同步,请重新发送"))

    expect(feedback).toEqual({
      friendlyMessage: "API Key 已在其他设备更新,已自动同步,请重新发送",
      systemMessage: "请求失败：API Key 已在其他设备更新,已自动同步,请重新发送",
      showToast: false,
    })
  })

  it("does not allow stale or aborted requests to update streaming UI", () => {
    expect(isCurrentChatRequest(2, 2)).toBe(true)
    expect(isCurrentChatRequest(1, 2)).toBe(false)
    expect(shouldApplyChatRequestUpdate(2, 2, false)).toBe(true)
    expect(shouldApplyChatRequestUpdate(1, 2, false)).toBe(false)
    expect(shouldApplyChatRequestUpdate(2, 2, true)).toBe(false)
  })

  it("pins a delayed cancelled outcome to the original tool message", () => {
    const parts = upsertTerminalDocumentCoveragePart(
      [{
        type: "tool",
        toolCallId: "batch-call",
        name: "run_batch_analysis",
        status: "error",
        outcome: {
          status: "cancelled",
          recoveryAction: "none",
          failureKind: "cancelled",
        },
      }],
      {
        status: "cancelled",
        recoveryAction: "resume",
        failureKind: "cancelled",
        scope: "file",
        taskId: "batch-2eb3186a",
        path: "/cases/demo/materials/1388.pdf",
        totalPages: 27,
        completedPages: 0,
        coveredPageRanges: [],
        canResume: true,
        diagnostics: {
          resumedTaskId: "batch-2eb3186a",
          resumedAnalysedWindows: 0,
          resumedAnalysedPages: 0,
          checkpointHitPages: 27,
          requestedPages: 27,
          ocrBatchTasks: 0,
        },
      },
    )

    expect(parts).toHaveLength(2)
    expect(parts[1]).toMatchObject({
      type: "document_coverage",
      coverage: [{
        path: "/cases/demo/materials/1388.pdf",
        totalPages: 27,
        coveredPageRanges: [],
        status: "cancelled",
        taskId: "batch-2eb3186a",
        reuse: {
          resumedTaskId: "batch-2eb3186a",
          analysedWindows: 0,
          analysedPages: 0,
          checkpointHitPages: 27,
          requestedPages: 27,
          ocrBatchTasks: 0,
        },
      }],
    })
  })
})
