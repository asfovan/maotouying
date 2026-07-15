import { afterEach, describe, expect, it } from "vitest"
import { ensurePdfJsCompatibility } from "@/lib/pdf-js-compat"

const promiseDescriptor = Object.getOwnPropertyDescriptor(Promise, "withResolvers")
const urlDescriptor = Object.getOwnPropertyDescriptor(URL, "parse")
const abortSignalDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any")

afterEach(() => {
  restoreProperty(Promise, "withResolvers", promiseDescriptor)
  restoreProperty(URL, "parse", urlDescriptor)
  restoreProperty(AbortSignal, "any", abortSignalDescriptor)
})

describe("PDF.js compatibility", () => {
  it("polyfills Promise.withResolvers", async () => {
    Object.defineProperty(Promise, "withResolvers", { configurable: true, value: undefined })
    ensurePdfJsCompatibility()

    const promiseConstructor = Promise as typeof Promise & {
      withResolvers: <T>() => {
        promise: Promise<T>
        resolve: (value: T) => void
      }
    }
    const deferred = promiseConstructor.withResolvers<string>()
    deferred.resolve("ready")
    await expect(deferred.promise).resolves.toBe("ready")
  })

  it("polyfills URL.parse with null-on-failure semantics", () => {
    Object.defineProperty(URL, "parse", { configurable: true, value: undefined })
    ensurePdfJsCompatibility()

    const urlConstructor = URL as typeof URL & {
      parse: (url: string, base?: string) => URL | null
    }
    expect(urlConstructor.parse("document.pdf", "https://example.com/case/")?.href).toBe(
      "https://example.com/case/document.pdf",
    )
    expect(urlConstructor.parse("http://[invalid")).toBeNull()
  })

  it("polyfills AbortSignal.any and forwards the abort reason", () => {
    Object.defineProperty(AbortSignal, "any", { configurable: true, value: undefined })
    ensurePdfJsCompatibility()

    const first = new AbortController()
    const second = new AbortController()
    const abortSignalConstructor = AbortSignal as typeof AbortSignal & {
      any: (signals: AbortSignal[]) => AbortSignal
    }
    const combined = abortSignalConstructor.any([first.signal, second.signal])
    second.abort("cancelled")

    expect(combined.aborted).toBe(true)
    expect(combined.reason).toBe("cancelled")
  })
})

function restoreProperty(
  target: object,
  property: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
) {
  if (descriptor) {
    Object.defineProperty(target, property, descriptor)
  } else {
    Reflect.deleteProperty(target, property)
  }
}
