import { describe, expect, it } from "vitest"
import { isFinalAssistantTextOutput } from "@/lib/chat-message-meta"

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
})
