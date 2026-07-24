import { describe, expect, it } from "vitest"
import { isTimelineRecordCurrent } from "@/lib/timeline-index"

const fingerprint = {
  sizeBytes: 10,
  modifiedNs: "20",
  sha256: "abc",
}

describe("timeline index status", () => {
  it("requires a successful matching fingerprint and extractor version", () => {
    const base = {
      relativePath: "timeline/a.pdf",
      processedAt: "2026-07-23T00:00:00.000Z",
      eventsExtracted: 0,
      sourceFingerprint: fingerprint,
      extractorVersion: "v1",
      status: "success" as const,
    }

    expect(isTimelineRecordCurrent(base, fingerprint, "v1")).toBe(true)
    expect(isTimelineRecordCurrent({ ...base, status: "failed" }, fingerprint, "v1")).toBe(false)
    expect(isTimelineRecordCurrent({ ...base, extractorVersion: "old" }, fingerprint, "v1")).toBe(false)
    expect(isTimelineRecordCurrent(base, { ...fingerprint, sha256: "changed" }, "v1")).toBe(false)
  })
})
