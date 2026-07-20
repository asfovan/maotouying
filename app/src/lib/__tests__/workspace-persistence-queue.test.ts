import { beforeEach, describe, expect, it } from "vitest"
import {
  enqueueWorkspacePersistence,
  flushWorkspacePersistence,
  resetWorkspacePersistenceQueueForTests,
} from "@/lib/workspace-persistence-queue"

describe("workspace persistence queue", () => {
  beforeEach(() => {
    resetWorkspacePersistenceQueueForTests()
  })

  it("runs saves serially in enqueue order", async () => {
    const events: string[] = []
    let releaseFirst: (() => void) | undefined
    let releaseSecond: (() => void) | undefined

    const first = enqueueWorkspacePersistence(async () => {
      events.push("first:start")
      await new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      events.push("first:end")
    })
    const second = enqueueWorkspacePersistence(async () => {
      events.push("second:start")
      await new Promise<void>((resolve) => {
        releaseSecond = resolve
      })
      events.push("second:end")
    })

    await Promise.resolve()
    expect(events).toEqual(["first:start"])
    releaseFirst?.()
    await first
    await Promise.resolve()
    expect(events).toEqual(["first:start", "first:end", "second:start"])
    releaseSecond?.()
    await second
    await flushWorkspacePersistence()
    expect(events).toEqual(["first:start", "first:end", "second:start", "second:end"])
  })
})
