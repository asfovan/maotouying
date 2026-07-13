import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}))

import {
  mergeGeneratedTimelineEvents,
  readTimelineEvents,
  writeTimelineEvents,
} from "@/lib/timeline-events-persistence"

describe("timeline-events-persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it("filters invalid records when reading events", async () => {
    mocks.readFile.mockResolvedValue(JSON.stringify({
      events: [
        {
          id: "evt-1",
          date: "2024-01-01",
          dateConfidence: "exact",
          event: "签订合同",
          parties: [],
          refs: [],
          createdAt: "2024-01-01T00:00:00.000Z",
          updatedAt: "2024-01-01T00:00:00.000Z",
        },
        { id: 123, event: null },
      ],
    }))

    await expect(readTimelineEvents("/cases/demo")).resolves.toEqual([
      expect.objectContaining({
        id: "evt-1",
        event: "签订合同",
      }),
    ])
  })

  it("writes timeline-events.json with wrapped metadata", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2024-01-01T00:00:00.000Z"))

    await writeTimelineEvents("/cases/demo", [
      {
        id: "evt-1",
        date: "2024-01-01",
        dateConfidence: "exact",
        event: "签订合同",
        parties: [],
        refs: ["materials/合同.pdf"],
        createdAt: "2024-01-01T00:00:00.000Z",
        updatedAt: "2024-01-01T00:00:00.000Z",
      },
    ])

    expect(mocks.createDirectory).toHaveBeenCalledWith("/cases/demo/.zhenguo")
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)

    const [, writtenContent] = mocks.writeFile.mock.calls[0]
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/timeline-events.json",
      writtenContent,
    )
    expect(JSON.parse(writtenContent)).toEqual({
      events: [
        expect.objectContaining({
          id: "evt-1",
          event: "签订合同",
        }),
      ],
      updatedAt: "2024-01-01T00:00:00.000Z",
    })
  })

  it("merges generated events, infers confidence, and deduplicates by date plus event", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2024-01-02T03:04:05.000Z"))

    mocks.readFile.mockResolvedValue(JSON.stringify({
      events: [
        {
          id: "existing-id",
          date: "2024-01-01",
          dateConfidence: "exact",
          event: "签订合同",
          parties: [],
          refs: ["materials/合同.pdf"],
          createdAt: "2024-01-01T00:00:00.000Z",
          updatedAt: "2024-01-01T00:00:00.000Z",
        },
      ],
    }))

    await mergeGeneratedTimelineEvents("/cases/demo", [
      { date: "2024-01-01", event: "签订合同", source: "materials/合同.pdf" },
      {
        date: "2024-01-01",
        event: "签订合同",
        source: "evidence/签约照片.jpg",
        sourceLocation: "evidence/签约照片.jpg#chars=11200-23200",
        excerpt: "双方于2024年1月1日签订合同",
      },
      { date: "2024-01", event: "支付首付款", source: "materials/付款凭证.pdf" },
      { date: "unknown", event: "双方口头沟通", source: "notes/会议纪要.md" },
    ])

    const [, writtenContent] = mocks.writeFile.mock.calls[0]
    const parsed = JSON.parse(writtenContent) as { events: Array<Record<string, unknown>>; updatedAt: string }

    expect(parsed.updatedAt).toBe("2024-01-02T03:04:05.000Z")
    expect(parsed.events).toEqual([
      expect.objectContaining({
        date: "2024-01",
        dateConfidence: "approx",
        event: "支付首付款",
        refs: ["materials/付款凭证.pdf"],
        skillOrigin: "timeline-generator",
      }),
      expect.objectContaining({
        id: "existing-id",
        date: "2024-01-01",
        event: "签订合同",
        refs: ["materials/合同.pdf", "evidence/签约照片.jpg"],
        notes: expect.stringContaining("#chars=11200-23200"),
      }),
      expect.objectContaining({
        date: "unknown",
        dateConfidence: "unknown",
        event: "双方口头沟通",
        refs: ["notes/会议纪要.md"],
        skillOrigin: "timeline-generator",
      }),
    ])
  })
})
