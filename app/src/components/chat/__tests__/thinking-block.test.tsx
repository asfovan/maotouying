import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import {
  getThinkingBlockLabelPrefix,
  ThinkingBlock,
} from "@/components/chat/thinking-block"

const BLOCKS = [{ type: "thinking" as const, thinking: "先核对事实。" }]

describe("ThinkingBlock", () => {
  it.each([
    ["openai", "推理过程"],
    ["anthropic", "推理过程"],
    ["minimax", "思考过程"],
    ["deepseek", "深度思考"],
  ] as const)("uses the provider-specific label for %s", (providerId, expected) => {
    const html = renderToStaticMarkup(
      <ThinkingBlock
        blocks={BLOCKS}
        labelPrefix={getThinkingBlockLabelPrefix(providerId)}
      />,
    )

    expect(html).toContain(`${expected} · 6 字`)
  })

  it("uses compact muted typography for the reasoning process", () => {
    const html = renderToStaticMarkup(
      <ThinkingBlock
        blocks={BLOCKS}
        defaultExpanded
        labelPrefix="推理过程"
      />,
    )

    expect(html).toContain("text-[12px]")
    expect(html).toContain("font-normal")
    expect(html).toContain("leading-[1.5]")
    expect(html).toContain("text-muted-foreground")
  })
})
