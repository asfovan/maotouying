export interface ProcessingRunLifecycle {
  isActive(): boolean
  start(): void
  finish(): void
  clearStopNotice(): void
  setStopNotice(message: string): void
  consumeStopNotice(): string | null
}

export function createProcessingRunLifecycle(): ProcessingRunLifecycle {
  let active = false
  let stopNotice: string | null = null

  return {
    isActive: () => active,
    start: () => { active = true },
    finish: () => { active = false },
    clearStopNotice: () => { stopNotice = null },
    setStopNotice: (message) => { stopNotice = message },
    consumeStopNotice: () => {
      const message = stopNotice
      stopNotice = null
      return message
    },
  }
}

export function createReleaseHandle<T>(releaseItem: (item: T) => void) {
  let current: T | null = null
  return {
    set(item: T) {
      current = item
      return item
    },
    get(): T | null {
      return current
    },
    release() {
      if (current === null) return
      const item = current
      current = null
      releaseItem(item)
    },
  }
}

export function scheduleTaskRemoval(remove: () => void, delayMs: number) {
  globalThis.setTimeout(remove, delayMs)
}
