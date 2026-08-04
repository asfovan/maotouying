import { describe, expect, it, vi } from "vitest"
import {
  buildLongDocumentChunks,
  buildLongDocumentItemBatches,
  mergeOrderedLongDocumentText,
  runLongDocumentItemTask,
  runLongDocumentTask,
} from "@/lib/long-document"

describe("long-document", () => {
  it("prefers Markdown block boundaries and reconstructs ordered text", () => {
    const source = [
      "# 标题\n\n",
      "第一段。".repeat(40),
      "\n\n## 第二节\n\n",
      "- 项目一\n- 项目二\n",
    ].join("")
    const chunks = buildLongDocumentChunks(source, {
      maxChunkChars: 120,
      minBoundaryChars: 40,
      overlapChars: 0,
    })

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.map((chunk) => chunk.text).join("")).toBe(source)
    expect(chunks[0]?.start).toBe(0)
    expect(chunks.at(-1)?.end).toBe(source.length)
  })

  it("covers long CJK text with deterministic overlap", () => {
    const source = "这是用于测试的长句。".repeat(300)
    const chunks = buildLongDocumentChunks(source, {
      maxChunkChars: 500,
      overlapChars: 80,
      semanticMarkdown: false,
    })

    expect(chunks.length).toBeGreaterThan(1)
    for (let index = 1; index < chunks.length; index += 1) {
      expect(chunks[index]!.start).toBeLessThanOrEqual(chunks[index - 1]!.end)
    }
    expect(chunks.at(-1)?.end).toBe(source.length)
  })

  it("keeps chunk results ordered even when concurrency completes out of order", async () => {
    const result = await runLongDocumentTask({
      text: "A".repeat(350),
      mode: "ordered-transform",
      chunkOptions: { maxChunkChars: 100, semanticMarkdown: false },
      concurrency: 3,
      processChunk: async (chunk) => {
        await new Promise((resolve) => setTimeout(resolve, (4 - chunk.index) * 2))
        return chunk.text
      },
      merge: (results) => mergeOrderedLongDocumentText(results),
    })

    expect(result).toBe("A".repeat(350))
  })

  it("retries a transient chunk failure once", async () => {
    const processChunk = vi.fn(async (_chunk, context: { attempt: number }) => {
      if (context.attempt === 1) throw new Error("network timeout")
      return "ok"
    })

    const result = await runLongDocumentTask({
      text: "content",
      mode: "map-reduce",
      processChunk,
      getRetryDelayMs: () => 0,
      merge: (results) => results.join(","),
    })

    expect(result).toBe("ok")
    expect(processChunk).toHaveBeenCalledTimes(2)
  })

  it("retries a streaming response body decode failure once", async () => {
    const processChunk = vi.fn(async (_chunk, context: { attempt: number }) => {
      if (context.attempt === 1) {
        throw new Error("Failed to read streaming response: error decoding response body")
      }
      return "recovered"
    })

    const result = await runLongDocumentTask({
      text: "content",
      mode: "ordered-transform",
      processChunk,
      getRetryDelayMs: () => 0,
      merge: (results) => results.join(""),
    })

    expect(result).toBe("recovered")
    expect(processChunk).toHaveBeenCalledTimes(2)
  })

  it("does not merge partial results after a chunk failure", async () => {
    const merge = vi.fn(() => "unexpected")
    await expect(runLongDocumentTask({
      text: "A".repeat(250),
      mode: "structured-extract",
      chunkOptions: { maxChunkChars: 100, overlapChars: 10, semanticMarkdown: false },
      processChunk: async (chunk) => {
        if (chunk.index === 1) throw new Error("invalid model output")
        return chunk.text
      },
      merge,
    })).rejects.toThrow("invalid model output")
    expect(merge).not.toHaveBeenCalled()
  })

  it("settles queued chunk promises after a delayed failure instead of hanging", async () => {
    const task = runLongDocumentTask({
      text: "A".repeat(450),
      mode: "structured-extract",
      chunkOptions: { maxChunkChars: 100, overlapChars: 0, semanticMarkdown: false },
      concurrency: 1,
      processChunk: async (chunk) => {
        if (chunk.index === 0) {
          await new Promise((resolve) => setTimeout(resolve, 10))
          throw new Error("delayed chunk failure")
        }
        return chunk.text
      },
      merge: (results) => results.join(""),
    })

    await expect(Promise.race([
      task,
      new Promise((_, reject) => setTimeout(() => reject(new Error("executor hung")), 250)),
    ])).rejects.toThrow("delayed chunk failure")
  })

  it("honors retry-after delays and keeps the delay cancellable", async () => {
    vi.useFakeTimers()
    try {
      const processChunk = vi.fn(async (_chunk, context: { attempt: number }) => {
        if (context.attempt === 1) {
          throw new Error("Organization Rate limit exceeded, please try again after 1 seconds")
        }
        return "ok"
      })
      const task = runLongDocumentTask({
        text: "content",
        mode: "map-reduce",
        processChunk,
        merge: (results) => results.join(""),
      })

      await vi.advanceTimersByTimeAsync(0)
      expect(processChunk).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(999)
      expect(processChunk).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      await expect(task).resolves.toBe("ok")
      expect(processChunk).toHaveBeenCalledTimes(2)

      const controller = new AbortController()
      const cancelledProcess = vi.fn(async () => {
        throw new Error("network timeout")
      })
      const cancelledTask = runLongDocumentTask({
        text: "content",
        mode: "map-reduce",
        signal: controller.signal,
        processChunk: cancelledProcess,
        getRetryDelayMs: () => 10_000,
        merge: (results) => results.join(""),
      })
      await vi.advanceTimersByTimeAsync(0)
      controller.abort()
      await expect(cancelledTask).rejects.toMatchObject({ name: "AbortError" })
      expect(cancelledProcess).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("batches structured items by weight and preserves result order", async () => {
    expect(buildLongDocumentItemBatches([4, 4, 7], 10, (item) => item)).toEqual([
      { index: 0, items: [4, 4], weight: 8 },
      { index: 1, items: [7], weight: 7 },
    ])

    const result = await runLongDocumentItemTask({
      items: ["a", "bb", "ccc"],
      maxBatchWeight: 3,
      getItemWeight: (item) => item.length,
      concurrency: 2,
      processBatch: async (batch) => batch.items.join(""),
      merge: (results) => results.join("|"),
    })
    expect(result).toBe("abb|ccc")
  })

  it("settles queued item batches after a delayed failure instead of hanging", async () => {
    const task = runLongDocumentItemTask({
      items: [1, 2, 3, 4],
      maxBatchWeight: 1,
      getItemWeight: () => 1,
      concurrency: 1,
      processBatch: async (batch) => {
        if (batch.index === 0) {
          await new Promise((resolve) => setTimeout(resolve, 10))
          throw new Error("delayed batch failure")
        }
        return batch.items[0]
      },
      merge: (results) => results,
    })

    await expect(Promise.race([
      task,
      new Promise((_, reject) => setTimeout(() => reject(new Error("item executor hung")), 250)),
    ])).rejects.toThrow("delayed batch failure")
  })
})
