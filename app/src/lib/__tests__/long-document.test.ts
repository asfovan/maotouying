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
      merge: (results) => results.join(","),
    })

    expect(result).toBe("ok")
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
})
