import { describe, expect, it } from "vitest"

import {
  formatWorkingElapsed,
  limitStreamingStatusLines,
} from "@/lib/chat-working-status"

describe("chat working status helpers", () => {
  it("formats elapsed seconds in Chinese for the status line", () => {
    expect(formatWorkingElapsed(0)).toBe("0 秒")
    expect(formatWorkingElapsed(9.8)).toBe("9 秒")
    expect(formatWorkingElapsed(80)).toBe("1 分 20 秒")
    expect(formatWorkingElapsed(3723)).toBe("1 小时 2 分")
  })

  it("clamps invalid negative elapsed time", () => {
    expect(formatWorkingElapsed(-3)).toBe("0 秒")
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
