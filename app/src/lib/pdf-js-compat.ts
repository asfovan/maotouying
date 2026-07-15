interface PromiseResolvers<T> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

type CompatiblePromiseConstructor = PromiseConstructor & {
  withResolvers?: <T>() => PromiseResolvers<T>
}

type CompatibleUrlConstructor = typeof URL & {
  parse?: (url: string | URL, base?: string | URL) => URL | null
}

type CompatibleAbortSignalConstructor = typeof AbortSignal & {
  any?: (signals: Iterable<AbortSignal>) => AbortSignal
}

export function ensurePdfJsCompatibility() {
  const promiseConstructor = Promise as CompatiblePromiseConstructor
  if (!promiseConstructor.withResolvers) {
    promiseConstructor.withResolvers = <T>() => {
      let resolve!: PromiseResolvers<T>["resolve"]
      let reject!: PromiseResolvers<T>["reject"]
      const promise = new Promise<T>((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      return { promise, resolve, reject }
    }
  }

  const urlConstructor = URL as CompatibleUrlConstructor
  if (!urlConstructor.parse) {
    urlConstructor.parse = (url, base) => {
      try {
        return new URL(url, base)
      } catch {
        return null
      }
    }
  }

  const abortSignalConstructor = AbortSignal as CompatibleAbortSignalConstructor
  if (!abortSignalConstructor.any) {
    abortSignalConstructor.any = (signals) => {
      const controller = new AbortController()
      const signalList = Array.from(signals)
      const listeners = new Map<AbortSignal, () => void>()

      const abortFrom = (signal: AbortSignal) => {
        if (!controller.signal.aborted) {
          controller.abort(signal.reason)
        }
        for (const [candidate, listener] of listeners) {
          candidate.removeEventListener("abort", listener)
        }
        listeners.clear()
      }

      for (const signal of signalList) {
        if (signal.aborted) {
          abortFrom(signal)
          break
        }
        const listener = () => abortFrom(signal)
        listeners.set(signal, listener)
        signal.addEventListener("abort", listener, { once: true })
      }

      return controller.signal
    }
  }
}
