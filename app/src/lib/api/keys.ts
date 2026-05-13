import { apiGet, apiPost } from "@/lib/api-client"

export type ApiKey = {
  id: number
  user_id: number
  key: string
  name: string
  status: string
  quota: number
  quota_used: number
  expires_at: string | null
  created_at: string
  updated_at: string
  last_used_at?: string | null
}

export type ListKeysParams = {
  page?: number
  page_size?: number
  search?: string
  status?: string
  sort_by?: string
  sort_order?: "asc" | "desc"
}

export type PaginatedResponse<T> = {
  items: T[]
  total: number
  page: number
  page_size: number
}

type QueryValue = string | number | boolean

export function list(params: ListKeysParams = {}): Promise<PaginatedResponse<ApiKey>> {
  const query: Record<string, QueryValue> = {}

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      query[key] = value
    }
  }

  return apiGet<PaginatedResponse<ApiKey>>("/keys", query)
}

export function regenerate(): Promise<ApiKey> {
  return apiPost<ApiKey>("/keys/regenerate", {})
}

export const keysApi = {
  list,
  regenerate,
}
