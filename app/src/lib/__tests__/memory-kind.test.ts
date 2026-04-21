import { describe, expect, it } from "vitest"
import { getMemoryKindLabel, MEMORY_KIND_DEFINITIONS } from "@/lib/memory-kind"

describe("memory-kind helpers", () => {
  it("defines the supported memory kinds with labels and descriptions", () => {
    expect(MEMORY_KIND_DEFINITIONS).toHaveLength(4)
    expect(MEMORY_KIND_DEFINITIONS.map((definition) => definition.key)).toEqual([
      "summary",
      "decision",
      "followup",
      "note",
    ])
    expect(MEMORY_KIND_DEFINITIONS.every((definition) => definition.label && definition.description)).toBe(true)
  })

  it("returns the localized label for each memory kind", () => {
    expect(getMemoryKindLabel("summary")).toBe("摘要")
    expect(getMemoryKindLabel("decision")).toBe("决策")
    expect(getMemoryKindLabel("followup")).toBe("待跟进")
    expect(getMemoryKindLabel("note")).toBe("备注")
  })
})
