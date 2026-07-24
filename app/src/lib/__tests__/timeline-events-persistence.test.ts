import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  assertTimelineWriteAccess: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}))

vi.mock("@/lib/timeline-write-access", () => ({
  assertTimelineWriteAccess: mocks.assertTimelineWriteAccess,
}))

import {
  mergeGeneratedTimelineEvents,
  readTimelineEvents,
  removeGeneratedTimelineSource,
  replaceGeneratedTimelineEventsForSource,
  writeTimelineEvents,
} from "@/lib/timeline-events-persistence"

describe("timeline-events-persistence", () => {
  let persistedContent: string | null

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    persistedContent = null
    mocks.readFile.mockImplementation(async () => {
      if (persistedContent === null) {
        throw new Error("FILE_NOT_FOUND: missing")
      }
      return persistedContent
    })
    mocks.writeFile.mockImplementation(async (_path: string, content: string) => {
      persistedContent = content
    })
  })

  it("filters invalid records when reading events", async () => {
    persistedContent = JSON.stringify({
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
    })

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

    persistedContent = JSON.stringify({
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
    })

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

    const writtenContent = persistedContent!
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
        generatedSources: expect.arrayContaining([
          expect.objectContaining({ path: "evidence/签约照片.jpg" }),
        ]),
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

  it("removes only the selected generated source and preserves manual or shared events", async () => {
    persistedContent = JSON.stringify({
      events: [
        {
          id: "only-a",
          date: "2024-01-01",
          dateConfidence: "exact",
          event: "仅由 A 生成",
          parties: [],
          refs: ["timeline/a.pdf"],
          manualRefs: [],
          generatedSources: [{ path: "timeline/a.pdf" }],
          skillOrigin: "timeline-generator",
          createdAt: "2024-01-01T00:00:00.000Z",
          updatedAt: "2024-01-01T00:00:00.000Z",
        },
        {
          id: "shared",
          date: "2024-01-02",
          dateConfidence: "exact",
          event: "A 与 B 共同证明",
          parties: [],
          refs: ["timeline/a.pdf", "timeline/b.pdf"],
          manualRefs: [],
          generatedSources: [{ path: "timeline/a.pdf" }, { path: "timeline/b.pdf" }],
          skillOrigin: "timeline-generator",
          createdAt: "2024-01-01T00:00:00.000Z",
          updatedAt: "2024-01-01T00:00:00.000Z",
        },
        {
          id: "manual",
          date: "2024-01-03",
          dateConfidence: "exact",
          event: "人工事件",
          parties: [],
          refs: ["notes/manual.md", "timeline/a.pdf"],
          manualRefs: ["notes/manual.md"],
          generatedSources: [{ path: "timeline/a.pdf" }],
          createdAt: "2024-01-01T00:00:00.000Z",
          updatedAt: "2024-01-01T00:00:00.000Z",
        },
      ],
    })

    await removeGeneratedTimelineSource("/cases/demo", "timeline/a.pdf")
    const events = await readTimelineEvents("/cases/demo")

    expect(events.map((event) => event.id)).toEqual(["shared", "manual"])
    expect(events.find((event) => event.id === "shared")?.refs).toEqual(["timeline/b.pdf"])
    expect(events.find((event) => event.id === "manual")?.refs).toEqual(["notes/manual.md"])
    expect(events.find((event) => event.id === "manual")?.manualRefs).toEqual(["notes/manual.md"])
    expect(events.find((event) => event.id === "manual")?.generatedSources).toEqual([])
  })

  it("treats a successful empty extraction as a source replacement", async () => {
    persistedContent = JSON.stringify({
      events: [{
        id: "old",
        date: "2024-01-01",
        dateConfidence: "exact",
        event: "旧事件",
        parties: [],
        refs: ["timeline/a.pdf"],
        generatedSources: [{ path: "timeline/a.pdf" }],
        skillOrigin: "timeline-generator",
        createdAt: "2024-01-01T00:00:00.000Z",
        updatedAt: "2024-01-01T00:00:00.000Z",
      }],
    })

    await replaceGeneratedTimelineEventsForSource("/cases/demo", "timeline/a.pdf", [])

    await expect(readTimelineEvents("/cases/demo")).resolves.toEqual([])
  })
})
