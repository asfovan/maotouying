import { describe, expect, it } from "vitest"

import {
  formatWorkingElapsed,
  limitStreamingStatusLines,
} from "@/lib/chat-working-status"

describe("chat working status helpers", () => {
  it("formats elapsed seconds for compact status display", () => {
    expect(formatWorkingElapsed(0)).toBe("0s")
    expect(formatWorkingElapsed(9.8)).toBe("9s")
    expect(formatWorkingElapsed(80)).toBe("1m20s")
    expect(formatWorkingElapsed(3723)).toBe("1h02m03s")
  })

  it("clamps invalid negative elapsed time", () => {
    expect(formatWorkingElapsed(-3)).toBe("0s")
  })

  it("shows at most four parallel statuses plus a remaining count", () => {
    expect(limitStreamingStatusLines(["一", "二", "三", "四", "五", "六"])).toEqual([
      "一",
      "二",
      "三",
      "四",
      "等 2 项",
    ])
  })
})
