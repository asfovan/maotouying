import { describe, expect, it } from "vitest"
import {
  formatAssistantMessageForSave,
  isFinalAssistantTextOutput,
} from "@/lib/chat-message-meta"

describe("chat message meta", () => {
  it("recognizes legacy and structured final assistant text output", () => {
    expect(isFinalAssistantTextOutput({
      role: "assistant",
      content: "合同审查已经完成。",
    })).toBe(true)
    expect(isFinalAssistantTextOutput({
      role: "assistant",
      content: "合同审查已经完成。",
      parts: [{ type: "text", text: "合同审查已经完成。" }],
    })).toBe(true)
  })

  it("rejects tool calls even when the model emits introductory text", () => {
    expect(isFinalAssistantTextOutput({
      role: "assistant",
      content: "我先执行合同审查。",
      toolCalls: [{
        id: "tool-1",
        name: "run_contract_review",
        arguments: {},
        startedAt: 1,
      }],
      parts: [
        { type: "text", text: "我先执行合同审查。" },
        {
          type: "tool",
          toolCallId: "tool-1",
          name: "run_contract_review",
          status: "running",
        },
      ],
    })).toBe(false)
  })

  it("rejects tool and artifact-only assistant messages", () => {
    expect(isFinalAssistantTextOutput({
      role: "assistant",
      content: "",
      parts: [{
        type: "tool",
        toolCallId: "tool-1",
        name: "run_contract_review",
        status: "running",
      }],
    })).toBe(false)
    expect(isFinalAssistantTextOutput({
      role: "assistant",
      content: "合同审查结果",
      parts: [{
        type: "analysis_result",
        resultId: "result-1",
        analysisType: "contract_review",
        summary: "合同审查结果",
      }],
    })).toBe(false)
  })

  it("includes rendered pkulaw cards when saving an assistant message", () => {
    const content = formatAssistantMessageForSave({
      content: "北大法宝已完成 1/1 项调用，展示 1 条结果。",
      parts: [{
        type: "pkulaw_result",
        command: "/fabao",
        toolName: "search_case",
        title: "司法案例 · 语义检索",
        querySummary: "房屋租赁合同到期后拒绝退还押金",
        result: {
          items: [{
            id: "case-1",
            title: "某房屋租赁合同纠纷民事判决书",
            subtitle: "（2024）京0105民初1号",
            metadata: [{ label: "法院", value: "北京市朝阳区人民法院" }],
            excerpt: "出租人应当返还租赁押金。",
            sourceUrl: "https://www.pkulaw.com/pfnl/example.html",
          }],
          total: 1,
        },
      }],
    })

    expect(content).toContain("北大法宝已完成 1/1 项调用")
    expect(content).toContain("# 司法案例 · 语义检索")
    expect(content).toContain("- 检索条件：房屋租赁合同到期后拒绝退还押金")
    expect(content).toContain("[某房屋租赁合同纠纷民事判决书](https://www.pkulaw.com/pfnl/example.html)")
    expect(content).toContain("- 法院：北京市朝阳区人民法院")
    expect(content).toContain("出租人应当返还租赁押金。")
  })

  it("keeps synthesis text together with multiple pkulaw result cards", () => {
    const content = formatAssistantMessageForSave({
      content: "北大法宝已完成 2/2 项调用，展示 2 条结果。",
      parts: [
        {
          type: "pkulaw_result",
          command: "/fabao",
          toolName: "search_article",
          title: "法律法规 · 语义检索",
          querySummary: "租赁押金返还",
          result: { items: [{ id: "law-1", title: "相关法规" }] },
        },
        {
          type: "pkulaw_result",
          command: "/fabao",
          toolName: "search_case",
          title: "司法案例 · 语义检索",
          querySummary: "租赁押金返还案例",
          result: { items: [{ id: "case-1", title: "相关案例" }] },
        },
        { type: "text", text: "### 综合分析\n\n法规与案例均支持返还押金。" },
      ],
    })

    expect(content).toContain("# 法律法规 · 语义检索")
    expect(content).toContain("# 司法案例 · 语义检索")
    expect(content).toContain("### 综合分析")
  })

  it("saves every pkulaw result even though the UI paginates the cards", () => {
    const content = formatAssistantMessageForSave({
      content: "北大法宝已完成 1/1 项调用，展示 7 条结果。",
      parts: [{
        type: "pkulaw_result",
        command: "/fabao",
        toolName: "search_case",
        title: "司法案例 · 语义检索",
        querySummary: "租赁押金返还案例",
        result: {
          items: Array.from({ length: 7 }, (_, index) => ({
            id: `case-${index + 1}`,
            title: `租赁案例 ${index + 1}`,
          })),
          total: 7,
        },
      }],
    })

    expect(content).toContain("## 1. 租赁案例 1")
    expect(content).toContain("## 7. 租赁案例 7")
  })
})
