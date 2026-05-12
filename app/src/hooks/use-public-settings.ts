import { useCallback, useEffect, useState } from "react"
import * as authApi from "@/lib/api/auth"
import { getErrorMessage } from "@/lib/api-client"
import type { PublicSettings } from "@/lib/api/auth"

type CacheEntry = {
  data: PublicSettings
  expiresAt: number
}

type PublicSettingsState = {
  data: PublicSettings | null
  isLoading: boolean
  error: string | null
  refresh: () => Promise<void>
}

const TTL_MS = 15 * 60 * 1000

let cache: CacheEntry | null = null
let inflight: Promise<PublicSettings> | null = null

async function fetchSettings(force = false): Promise<PublicSettings> {
  if (!force && cache && cache.expiresAt > Date.now()) {
    return cache.data
  }

  if (!force && inflight) {
    return inflight
  }

  inflight = authApi.getPublicSettings()
    .then((data) => {
      cache = {
        data,
        expiresAt: Date.now() + TTL_MS,
      }
      return data
    })
    .finally(() => {
      inflight = null
    })

  return inflight
}

export function usePublicSettings(): PublicSettingsState {
  const [data, setData] = useState<PublicSettings | null>(() => cache?.data ?? null)
  const [isLoading, setIsLoading] = useState(() => !cache)
  const [error, setError] = useState<string | null>(null)

  const loadSettings = useCallback(async (force = false) => {
    setIsLoading(true)
    setError(null)

    try {
      const nextData = await fetchSettings(force)
      setData(nextData)
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function hydrate() {
      setIsLoading(!cache)
      setError(null)

      try {
        const nextData = await fetchSettings()
        if (!cancelled) {
          setData(nextData)
        }
      } catch (requestError) {
        if (!cancelled) {
          setError(getErrorMessage(requestError))
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void hydrate()

    return () => {
      cancelled = true
    }
  }, [])

  return {
    data,
    isLoading,
    error,
    refresh: () => loadSettings(true),
  }
}
