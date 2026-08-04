import PQueue from "p-queue"
import {
  buildLongDocumentChunks,
  DEFAULT_LONG_DOCUMENT_OVERLAP_CHARS,
} from "@/lib/long-document/chunking"
import type {
  LongDocumentChunk,
  LongDocumentChunkContext,
  LongDocumentChunkOptions,
  LongDocumentExecutionMode,
  LongDocumentItemBatch,
  LongDocumentItemBatchContext,
  LongDocumentProgress,
} from "@/lib/long-document/types"

export interface RunLongDocumentTaskOptions<TChunkResult, TResult> {
  text: string
  mode: LongDocumentExecutionMode
  chunkOptions?: LongDocumentChunkOptions
  concurrency?: number
  queue?: PQueue
  signal?: AbortSignal
  processChunk: (
    chunk: LongDocumentChunk,
    context: LongDocumentChunkContext,
  ) => Promise<TChunkResult>
  merge: (
    results: readonly TChunkResult[],
    chunks: readonly LongDocumentChunk[],
  ) => TResult | Promise<TResult>
  onProgress?: (progress: LongDocumentProgress) => void
  onChunksReady?: (chunks: readonly LongDocumentChunk[]) => void
  onChunkStarted?: (chunk: LongDocumentChunk, totalChunks: number) => void
  onChunkSettled?: (chunk: LongDocumentChunk, totalChunks: number) => void
  assertSourceCurrent?: () => void | Promise<void>
  shouldRetry?: (error: unknown) => boolean
  getRetryDelayMs?: (error: unknown, nextAttempt: number) => number
}

export interface RunLongDocumentItemTaskOptions<TItem, TBatchResult, TResult> {
  items: readonly TItem[]
  maxBatchWeight: number
  getItemWeight: (item: TItem) => number
  concurrency?: number
  signal?: AbortSignal
  processBatch: (
    batch: LongDocumentItemBatch<TItem>,
    context: LongDocumentItemBatchContext,
  ) => Promise<TBatchResult>
  merge: (
    results: readonly TBatchResult[],
    batches: readonly LongDocumentItemBatch<TItem>[],
  ) => TResult | Promise<TResult>
  shouldRetry?: (error: unknown) => boolean
  getRetryDelayMs?: (error: unknown, nextAttempt: number) => number
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException("Long document task cancelled", "AbortError")
  }
}

function defaultShouldRetry(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /(?:timeout|timed out|network|fetch|connection|temporar|rate.?limit|too many requests|stream(?:ing)? response|response body|error decoding|body decode|HTTP\s+(?:408|409|425|429|5\d\d)|网络|连接|超时|限流|稍后重试|流式响应|响应传输中断)/i.test(message)
}

function defaultGetRetryDelayMs(error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  const retryAfterMatch = message.match(
    /(?:retry[- ]after\s*[:=]?|try again after)\s*(\d+(?:\.\d+)?)\s*(?:seconds?|秒)/i,
  )
  if (retryAfterMatch) {
    const seconds = Number.parseFloat(retryAfterMatch[1] ?? "")
    if (Number.isFinite(seconds)) {
      return Math.min(30_000, Math.max(0, Math.ceil(seconds * 1000)))
    }
  }
  return 2_000
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true
  if (!error || typeof error !== "object") return false
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown }
  return (
    candidate.name === "AbortError"
    || candidate.code === "ABORTED"
    || (typeof candidate.message === "string" && /^ABORTED\s*[:：]/.test(candidate.message))
  )
}

async function sleepWithAbort(delayMs: number, signal: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  if (delayMs <= 0) return

  await new Promise<void>((resolve, reject) => {
    const timeoutId = globalThis.setTimeout(() => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, delayMs)
    const onAbort = () => {
      globalThis.clearTimeout(timeoutId)
      signal.removeEventListener("abort", onAbort)
      reject(new DOMException("Long document task cancelled", "AbortError"))
    }
    signal.addEventListener("abort", onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
}

async function runChunkWithRetry<T>(
  chunk: LongDocumentChunk,
  totalChunks: number,
  signal: AbortSignal,
  processChunk: RunLongDocumentTaskOptions<T, unknown>["processChunk"],
  shouldRetry: (error: unknown) => boolean,
  getRetryDelayMs: (error: unknown, nextAttempt: number) => number,
): Promise<T> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    throwIfAborted(signal)
    try {
      return await processChunk(chunk, { signal, attempt, totalChunks })
    } catch (error) {
      throwIfAborted(signal)
      if (attempt >= 2 || !shouldRetry(error)) throw error
      await sleepWithAbort(getRetryDelayMs(error, attempt + 1), signal)
    }
  }
  throw new Error("长文分块处理失败")
}

export function buildLongDocumentItemBatches<TItem>(
  items: readonly TItem[],
  maxBatchWeight: number,
  getItemWeight: (item: TItem) => number,
): LongDocumentItemBatch<TItem>[] {
  const safeMaxWeight = Math.max(1, Math.floor(maxBatchWeight))
  const batches: LongDocumentItemBatch<TItem>[] = []
  let current: TItem[] = []
  let currentWeight = 0

  const closeBatch = () => {
    if (current.length === 0) return
    batches.push({ index: batches.length, items: current, weight: currentWeight })
    current = []
    currentWeight = 0
  }

  for (const item of items) {
    const weight = Math.max(1, Math.floor(getItemWeight(item)))
    if (current.length > 0 && currentWeight + weight > safeMaxWeight) {
      closeBatch()
    }
    current.push(item)
    currentWeight += weight
    if (currentWeight >= safeMaxWeight) {
      closeBatch()
    }
  }
  closeBatch()
  return batches
}

export async function runLongDocumentItemTask<TItem, TBatchResult, TResult>({
  items,
  maxBatchWeight,
  getItemWeight,
  concurrency = 1,
  signal,
  processBatch,
  merge,
  shouldRetry = defaultShouldRetry,
  getRetryDelayMs = defaultGetRetryDelayMs,
}: RunLongDocumentItemTaskOptions<TItem, TBatchResult, TResult>): Promise<TResult> {
  const controller = new AbortController()
  const abortFromParent = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener("abort", abortFromParent, { once: true })

  try {
    throwIfAborted(controller.signal)
    const batches = buildLongDocumentItemBatches(items, maxBatchWeight, getItemWeight)
    const results = new Array<TBatchResult>(batches.length)
    const queue = new PQueue({ concurrency: Math.max(1, Math.floor(concurrency)) })
    let firstFailure: unknown
    const tasks = batches.map((batch) => queue.add(async () => {
      try {
        results[batch.index] = await runChunkWithRetry(
          {
            index: batch.index,
            start: 0,
            end: batch.weight,
            text: "",
          },
          batches.length,
          controller.signal,
          async (_chunk, context) => processBatch(batch, {
            signal: context.signal,
            attempt: context.attempt,
            totalBatches: context.totalChunks,
          }),
          shouldRetry,
          getRetryDelayMs,
        )
      } catch (error) {
        if (!isAbortError(error)) firstFailure ??= error
        controller.abort()
        throw error
      }
    }))
    await Promise.allSettled(tasks)
    if (firstFailure !== undefined) throw firstFailure
    throwIfAborted(controller.signal)
    return await merge(results, batches)
  } finally {
    signal?.removeEventListener("abort", abortFromParent)
  }
}

export async function runLongDocumentTask<TChunkResult, TResult>({
  text,
  mode,
  chunkOptions,
  concurrency,
  queue: providedQueue,
  signal,
  processChunk,
  merge,
  onProgress,
  onChunksReady,
  onChunkStarted,
  onChunkSettled,
  assertSourceCurrent,
  shouldRetry = defaultShouldRetry,
  getRetryDelayMs = defaultGetRetryDelayMs,
}: RunLongDocumentTaskOptions<TChunkResult, TResult>): Promise<TResult> {
  const controller = new AbortController()
  const abortFromParent = () => controller.abort()
  if (signal?.aborted) {
    controller.abort()
  } else {
    signal?.addEventListener("abort", abortFromParent, { once: true })
  }

  try {
    throwIfAborted(controller.signal)
    await assertSourceCurrent?.()
    const chunks = buildLongDocumentChunks(text, {
      overlapChars: mode === "ordered-transform"
        ? 0
        : DEFAULT_LONG_DOCUMENT_OVERLAP_CHARS,
      ...chunkOptions,
    })
    onChunksReady?.(chunks)
    onProgress?.({
      phase: "planning",
      totalChunks: chunks.length,
      completedChunks: 0,
    })
    if (chunks.length === 0) {
      onProgress?.({ phase: "merging", totalChunks: 0, completedChunks: 0 })
      return await merge([], [])
    }

    const queue = providedQueue
      ?? new PQueue({ concurrency: Math.max(1, Math.floor(concurrency ?? 3)) })
    const results = new Array<TChunkResult>(chunks.length)
    let completedChunks = 0
    let firstFailure: unknown

    const tasks = chunks.map((chunk) => queue.add(async () => {
      throwIfAborted(controller.signal)
      onChunkStarted?.(chunk, chunks.length)
      onProgress?.({
        phase: "processing",
        totalChunks: chunks.length,
        completedChunks,
        currentChunk: chunk.index + 1,
      })
      try {
        results[chunk.index] = await runChunkWithRetry(
          chunk,
          chunks.length,
          controller.signal,
          processChunk,
          shouldRetry,
          getRetryDelayMs,
        )
        completedChunks += 1
        onProgress?.({
          phase: "processing",
          totalChunks: chunks.length,
          completedChunks,
          currentChunk: chunk.index + 1,
        })
      } catch (error) {
        if (!isAbortError(error)) firstFailure ??= error
        controller.abort()
        throw error
      } finally {
        onChunkSettled?.(chunk, chunks.length)
      }
    }))

    await Promise.allSettled(tasks)
    if (firstFailure !== undefined) throw firstFailure
    throwIfAborted(controller.signal)
    await assertSourceCurrent?.()
    onProgress?.({
      phase: "merging",
      totalChunks: chunks.length,
      completedChunks: chunks.length,
    })
    return await merge(results, chunks)
  } finally {
    signal?.removeEventListener("abort", abortFromParent)
  }
}
