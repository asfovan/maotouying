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
    for (const greetings of Object.values(ASSISTANT_GREETINGS)) {
      expect(greetings.length).toBeGreaterThanOrEqual(5)
    }
    expect(ASSISTANT_WELCOME_TIPS).toContain("历史会话按案件保存，随时可以回来继续")
    expect(ASSISTANT_WELCOME_TIPS.some((tip) => tip.includes("输入 @"))).toBe(false)
  })

  it("maps the built-in workflow catalog to the four assistant shortcuts", () => {
    expect(getAssistantWorkflowItems(BUILTIN_WORKFLOW_CONFIGS).map(({ meta }) => meta.title))
      .toEqual(["合同审查", "证据册", "时间线", "文档脱敏"])
  })
})
