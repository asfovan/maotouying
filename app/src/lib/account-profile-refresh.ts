import pRetry from "p-retry"
import { ApiError } from "@/lib/api-client"

const ACCOUNT_REFRESH_RETRIES = 2
const ACCOUNT_REFRESH_MIN_TIMEOUT_MS = 750
const ACCOUNT_REFRESH_MAX_TIMEOUT_MS = 3_000

export function isRetryableAccountRefreshError(error: unknown): boolean {
  return error instanceof ApiError && (
    error.status === 0
    || error.status === 429
    || error.status >= 500
  )
}

export function retryAccountRefresh<T>(operation: () => Promise<T>): Promise<T> {
  return pRetry(operation, {
    retries: ACCOUNT_REFRESH_RETRIES,
    factor: 2,
    minTimeout: ACCOUNT_REFRESH_MIN_TIMEOUT_MS,
    maxTimeout: ACCOUNT_REFRESH_MAX_TIMEOUT_MS,
    randomize: true,
    shouldRetry: ({ error }) => isRetryableAccountRefreshError(error),
  })
}
