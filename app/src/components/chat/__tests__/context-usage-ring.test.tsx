import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ContextUsageRing, describeContextUsage } from "@/components/chat/context-usage-ring"

const EFFECTIVE = 184_320

function render(usageRatio: number) {
  return renderToStaticMarkup(
    <ContextUsageRing
      usageRatio={usageRatio}
      estimatedInputTokens={Math.round(usageRatio * EFFECTIVE)}
      effectiveInputTokens={EFFECTIVE}
    />,
  )
}

function describeAt(usageRatio: number) {
  return describeContextUsage(usageRatio, Math.round(usageRatio * EFFECTIVE), EFFECTIVE)
}

describe("ContextUsageRing", () => {
  it("reports remaining context as a labelled ring", () => {
    const html = render(0.28)

    expect(html).toContain("上下文剩余 72%")
    expect(html).toContain("<svg")
    expect(html).toContain("stroke-dasharray")
  })

  it("shades the ring by how much context is left", () => {
    expect(render(0.1)).toContain("text-muted-foreground")
    expect(render(0.65)).toContain("text-amber-600")
    expect(render(0.9)).toContain("text-destructive")
  })

  it("draws a shorter arc as the conversation fills up", () => {
    const arcOf = (html: string) => Number(/stroke-dasharray="([\d.]+)/.exec(html)?.[1])

    expect(arcOf(render(0.8))).toBeLessThan(arcOf(render(0.2)))
  })
})

describe("describeContextUsage", () => {
  it("keeps the tone consistent with the rounded percentage it displays", () => {
    // 1 - 0.8 lands just under 0.2 in floating point but still reads as 20%.
    const usage = describeAt(0.8)

    expect(usage.label).toContain("20%")
    expect(usage.tone).toBe("text-amber-600")
  })

  it("warns about automatic compaction once the trigger ratio is reached", () => {
    expect(describeAt(0.8).compactionHint).toBe("继续对话将自动压缩较早历史")
    expect(describeAt(0.5).compactionHint).toBeNull()
  })

  it("clamps an over-budget conversation to zero remaining", () => {
    const usage = describeAt(1.4)

    expect(usage.label).toBe("上下文剩余 0%")
    expect(usage.tone).toBe("text-destructive")
  })

  it("formats the token detail with thousands separators", () => {
    expect(describeAt(0.25).detail).toBe("已用 46,080 / 184,320")
  })
})
