import { describe, expect, it } from "vitest"
import { getMessageModelDisplayName } from "@/components/chat/chat-model-marker"

describe("chat model marker", () => {
  it("groups OpenAI and Anthropic models under 榛果API", () => {
    expect(getMessageModelDisplayName({
      providerId: "openai",
      modelId: "gpt-5.6-terra",
      effortLevel: "xhigh",
    })).toBe("榛果API / gpt-5.6-terra · xhigh")

    expect(getMessageModelDisplayName({
      providerId: "anthropic",
      modelId: "claude-opus-5",
    })).toBe("榛果API / Opus 5")
  })

  // 目录下架某个模型后，历史消息只会退回显示原始 ID，绝不能被改标成别的模型。
  it("keeps a delisted model id instead of relabeling it to the new default", () => {
    expect(getMessageModelDisplayName({
      providerId: "anthropic",
      modelId: "claude-opus-4-8",
    })).toBe("榛果API / claude-opus-4-8")
  })

  it("keeps an unknown historical model id instead of relabeling it", () => {
    expect(getMessageModelDisplayName({
      providerId: "glm",
      modelId: "glm-legacy",
    })).toBe("GLM / glm-legacy")
  })
})
