import { describe, expect, it } from "vitest"
import {
  ASSISTANT_GREETINGS,
  ASSISTANT_WELCOME_TIPS,
  getAssistantGreetingPeriod,
  getAssistantWorkflowItems,
} from "@/components/chat/assistant-new-conversation"
import { BUILTIN_WORKFLOW_CONFIGS } from "@/hooks/use-workflow-configs"

describe("assistant new conversation", () => {
  it("selects greetings from the local time period boundaries", () => {
    expect(getAssistantGreetingPeriod(4)).toBe("late")
    expect(getAssistantGreetingPeriod(5)).toBe("morning")
    expect(getAssistantGreetingPeriod(11)).toBe("morning")
    expect(getAssistantGreetingPeriod(12)).toBe("afternoon")
    expect(getAssistantGreetingPeriod(17)).toBe("afternoon")
    expect(getAssistantGreetingPeriod(18)).toBe("evening")
    expect(getAssistantGreetingPeriod(22)).toBe("evening")
    expect(getAssistantGreetingPeriod(23)).toBe("late")
  })

  it("provides several rotating greetings and factual product tips", () => {
    expect(ASSISTANT_GREETINGS.morning).toHaveLength(11)
    expect(ASSISTANT_GREETINGS.afternoon).toHaveLength(10)
    expect(ASSISTANT_GREETINGS.evening).toHaveLength(10)
    expect(ASSISTANT_GREETINGS.late).toHaveLength(10)
    expect(ASSISTANT_WELCOME_TIPS).toContain("历史会话按案件保存，随时可以回来继续")
    expect(ASSISTANT_WELCOME_TIPS).toContain("输入 /fabao，可直接查询案例、案号、法规和法条原文")
    expect(ASSISTANT_WELCOME_TIPS).toContain("示例：/fabao 用人单位违法解除劳动合同，劳动者可以主张哪些赔偿或补偿？")
    expect(ASSISTANT_WELCOME_TIPS.some((tip) => tip.includes("输入 @"))).toBe(false)
  })

  it("maps the built-in workflow catalog to the four assistant shortcuts", () => {
    expect(getAssistantWorkflowItems(BUILTIN_WORKFLOW_CONFIGS).map(({ meta }) => meta.title))
      .toEqual(["合同审查", "证据册", "时间线", "文档脱敏"])
  })
})
