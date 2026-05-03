export class Semaphore {
  private available: number
  private readonly waiters: Array<() => void> = []

  constructor(maxConcurrency: number) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new Error("Semaphore concurrency must be a positive integer")
    }

    this.available = maxConcurrency
  }

  async acquire(): Promise<void> {
    if (this.available > 0) {
      this.available -= 1
      return
    }

    await new Promise<void>((resolve) => {
      this.waiters.push(resolve)
    })
  }

  release(): void {
    const next = this.waiters.shift()
    if (next) {
      next()
      return
    }

    this.available += 1
  }
}
