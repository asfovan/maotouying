import { describe, expect, it } from "vitest"
import {
  formatChatCalendarDateKey,
  formatChatMessageFullTime,
  formatChatMessageTime,
  formatChatRoundDate,
  getChatDateMarkerVisibility,
} from "@/lib/chat-time"

describe("chat time formatting", () => {
  const timestamp = new Date(2026, 6, 25, 19, 30, 45).getTime()

  it("formats a compact round date", () => {
    expect(formatChatRoundDate(timestamp)).toBe("07-25")
    expect(formatChatCalendarDateKey(timestamp)).toBe("2026-07-25")
  })

  it("formats compact and full assistant timestamps", () => {
    expect(formatChatMessageTime(timestamp)).toBe("19:30")
    expect(formatChatMessageFullTime(timestamp)).toBe("2026-07-25 19:30:45")
  })

  it("keeps only the first user message marker for each calendar date", () => {
    const nextDayTimestamp = new Date(2026, 6, 26, 8, 0, 0).getTime()
    const markerVisibility = getChatDateMarkerVisibility([
      { id: "user-1", role: "user", timestamp },
      { id: "assistant-1", role: "assistant", timestamp },
      { id: "user-2", role: "user", timestamp: timestamp + 60_000 },
      { id: "user-3", role: "user", timestamp: nextDayTimestamp },
    ])

    expect(markerVisibility).toEqual([true, false, false, true])
  })

  it("does not repeat a date marker when historical messages reuse an id", () => {
    expect(getChatDateMarkerVisibility([
      { id: "1", role: "user", timestamp },
      { id: "2", role: "assistant", timestamp },
      { id: "1", role: "user", timestamp: timestamp + 60_000 },
    ])).toEqual([true, false, false])
  })
})
