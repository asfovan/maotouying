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
      modelId: "claude-opus-4-8",
    })).toBe("榛果API / Opus 4.8")
  })

  it("keeps an unknown historical model id instead of relabeling it", () => {
    expect(getMessageModelDisplayName({
      providerId: "glm",
      modelId: "glm-legacy",
    })).toBe("GLM / glm-legacy")
  })
})
