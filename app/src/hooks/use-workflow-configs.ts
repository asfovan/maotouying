import { useCallback, useEffect, useState } from "react"
import * as workflowsApi from "@/lib/api/workflows"
import { getErrorMessage } from "@/lib/api-client"
import type { WorkflowConfig } from "@/lib/api/workflows"

type CacheEntry = {
  data: WorkflowConfig[]
  expiresAt: number
}

type WorkflowConfigsState = {
  data: WorkflowConfig[] | null
  isLoading: boolean
  error: string | null
  refresh: () => Promise<void>
}

const TTL_MS = 15 * 60 * 1000

let cache: CacheEntry | null = null
let inflight: Promise<WorkflowConfig[]> | null = null

async function fetchConfigs(force = false): Promise<WorkflowConfig[]> {
  if (!force && cache && cache.expiresAt > Date.now()) {
    return cache.data
  }

  if (!force && inflight) {
    return inflight
  }

  inflight = workflowsApi
    .getWorkflowConfigs()
    .then((configs) => {
      cache = {
        data: configs,
        expiresAt: Date.now() + TTL_MS,
      }
      return configs
    })
    .finally(() => {
      inflight = null
    })

  return inflight
}

export function useWorkflowConfigs(): WorkflowConfigsState {
  const [data, setData] = useState<WorkflowConfig[] | null>(() => cache?.data ?? null)
  const [isLoading, setIsLoading] = useState(() => !cache)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (force = false) => {
    setIsLoading(true)
    setError(null)

    try {
      const next = await fetchConfigs(force)
      setData(next)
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
        const next = await fetchConfigs()
        if (!cancelled) {
          setData(next)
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
    refresh: () => load(true),
  }
}
