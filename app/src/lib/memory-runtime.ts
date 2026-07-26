import { normalizePath } from "@/lib/path-utils"
import { readCaseMemory, readGlobalMemory } from "@/lib/memory-store"
import type { MemoryDocument } from "@/types/memory"

export interface CachedMemory {
  document: MemoryDocument
}

export interface MemoryScopeSnapshot {
  accountGeneration: number
  caseGeneration: number
  userId: number | null
  casePath: string | null
}

let activeUserId: number | null = null
let activeCasePath: string | null = null
let accountGeneration = 0
let caseGeneration = 0
const globalCache = new Map<number, CachedMemory>()
const caseCache = new Map<string, CachedMemory>()
const globalLoads = new Map<number, Promise<CachedMemory>>()
const caseLoads = new Map<string, Promise<CachedMemory>>()
const globalEpochs = new Map<number, number>()
const caseEpochs = new Map<string, number>()

function createCachedMemory(document: MemoryDocument): CachedMemory {
  return { document }
}

export function setActiveMemoryAccount(userId: number | null): void {
  if (activeUserId === userId) return
  activeUserId = userId
  accountGeneration += 1
  globalCache.clear()
  globalLoads.clear()
}

export function setActiveMemoryCase(casePath: string | null): void {
  const normalized = casePath ? normalizePath(casePath) : null
  if (activeCasePath === normalized) return
  activeCasePath = normalized
  caseGeneration += 1
  caseCache.clear()
  caseLoads.clear()
}

export function captureMemoryScope(): MemoryScopeSnapshot {
  return { accountGeneration, caseGeneration, userId: activeUserId, casePath: activeCasePath }
}

export function isMemoryScopeCurrent(snapshot: MemoryScopeSnapshot): boolean {
  return snapshot.accountGeneration === accountGeneration
    && snapshot.caseGeneration === caseGeneration
    && snapshot.userId === activeUserId
    && snapshot.casePath === activeCasePath
}

export function activateMemoryScope(userId: number | null, casePath: string | null): MemoryScopeSnapshot {
  setActiveMemoryAccount(userId)
  setActiveMemoryCase(casePath)
  return captureMemoryScope()
}

export function invalidateMemoryCache(change: { scope: "global"; userId: number } | { scope: "case"; casePath: string }): void {
  if (change.scope === "global") {
    globalCache.delete(change.userId)
    globalLoads.delete(change.userId)
    globalEpochs.set(change.userId, (globalEpochs.get(change.userId) ?? 0) + 1)
    return
  }
  const normalized = normalizePath(change.casePath)
  caseCache.delete(normalized)
  caseLoads.delete(normalized)
  caseEpochs.set(normalized, (caseEpochs.get(normalized) ?? 0) + 1)
}

export async function loadGlobalMemoryRuntime(userId: number): Promise<CachedMemory> {
  const cached = globalCache.get(userId)
  if (cached) return cached
  const inFlight = globalLoads.get(userId)
  if (inFlight) return inFlight
  const generation = accountGeneration
  const epoch = globalEpochs.get(userId) ?? 0
  let load: Promise<CachedMemory>
  load = readGlobalMemory(userId).then(createCachedMemory).then((next) => {
    if (activeUserId === userId && accountGeneration === generation && (globalEpochs.get(userId) ?? 0) === epoch) {
      globalCache.set(userId, next)
    }
    return next
  }).finally(() => {
    if (globalLoads.get(userId) === load) globalLoads.delete(userId)
  })
  globalLoads.set(userId, load)
  return load
}

export async function loadCaseMemoryRuntime(casePath: string): Promise<CachedMemory> {
  const normalized = normalizePath(casePath)
  const cached = caseCache.get(normalized)
  if (cached) return cached
  const inFlight = caseLoads.get(normalized)
  if (inFlight) return inFlight
  const generation = caseGeneration
  const epoch = caseEpochs.get(normalized) ?? 0
  let load: Promise<CachedMemory>
  load = readCaseMemory(normalized).then(createCachedMemory).then((next) => {
    if (activeCasePath === normalized && caseGeneration === generation && (caseEpochs.get(normalized) ?? 0) === epoch) {
      caseCache.set(normalized, next)
    }
    return next
  }).finally(() => {
    if (caseLoads.get(normalized) === load) caseLoads.delete(normalized)
  })
  caseLoads.set(normalized, load)
  return load
}

export function resetMemoryRuntimeForTests(): void {
  activeUserId = null
  activeCasePath = null
  accountGeneration = 0
  caseGeneration = 0
  globalCache.clear()
  caseCache.clear()
  globalLoads.clear()
  caseLoads.clear()
  globalEpochs.clear()
  caseEpochs.clear()
}
