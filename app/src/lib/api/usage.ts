import { apiGet } from "@/lib/api-client"

export type UserDashboardStats = {
  total_api_keys: number
  active_api_keys: number

  total_requests: number
  total_input_tokens: number
  total_output_tokens: number
  total_cache_creation_tokens: number
  total_cache_read_tokens: number
  total_tokens: number
  total_cost: number
  total_actual_cost: number

  today_requests: number
  today_input_tokens: number
  today_output_tokens: number
  today_cache_creation_tokens: number
  today_cache_read_tokens: number
  today_tokens: number
  today_cost: number
  today_actual_cost: number

  average_duration_ms: number
  rpm: number
  tpm: number
}

export type UserUsageTrendPoint = {
  date: string
  user_id: number
  email: string
  username: string
  requests: number
  tokens: number
  cost: number
  actual_cost: number
}

export type DashboardTrendResponse = {
  trend: UserUsageTrendPoint[]
  start_date: string
  end_date: string
  granularity: "day" | "hour" | string
}

export type ModelStat = {
  model: string
  requests: number
  input_tokens: number
  output_tokens: number
  cache_creation_tokens: number
  cache_read_tokens: number
  total_tokens: number
  cost: number
  actual_cost: number
  account_cost: number
}

export type DashboardModelsResponse = {
  models: ModelStat[]
  start_date: string
  end_date: string
}

export type UsageLog = {
  id: number
  model: string
  request_type?: number
  prompt_tokens?: number
  completion_tokens?: number
  input_tokens?: number
  output_tokens?: number
  total_tokens: number
  cost: number
  actual_cost: number
  duration_ms?: number
  stream?: boolean
  created_at: string
  api_key_id?: number
  api_key_name?: string
  [key: string]: unknown
}

export type ListUsageParams = {
  page?: number
  page_size?: number
  model?: string
  start_date?: string
  end_date?: string
  timezone?: string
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

export const USER_TIMEZONE = detectTimezone()

export function getDashboardStats(): Promise<UserDashboardStats> {
  return apiGet<UserDashboardStats>("/usage/dashboard/stats")
}

export function getDashboardTrend(params: {
  start_date?: string
  end_date?: string
  timezone?: string
  granularity?: "day" | "hour"
} = {}): Promise<DashboardTrendResponse> {
  return apiGet<DashboardTrendResponse>(
    "/usage/dashboard/trend",
    buildQuery({
      start_date: params.start_date,
      end_date: params.end_date,
      timezone: params.timezone ?? USER_TIMEZONE,
      granularity: params.granularity ?? "day",
    }),
  )
}

export function getDashboardModels(params: {
  start_date?: string
  end_date?: string
  timezone?: string
} = {}): Promise<DashboardModelsResponse> {
  return apiGet<DashboardModelsResponse>(
    "/usage/dashboard/models",
    buildQuery({
      start_date: params.start_date,
      end_date: params.end_date,
      timezone: params.timezone ?? USER_TIMEZONE,
    }),
  )
}

export async function listUsage(
  params: ListUsageParams = {},
): Promise<PaginatedResponse<UsageLog>> {
  const payload = await apiGet<unknown>(
    "/usage",
    buildQuery({
      page: params.page ?? 1,
      page_size: params.page_size ?? 20,
      model: params.model,
      start_date: params.start_date,
      end_date: params.end_date,
      timezone: params.timezone ?? USER_TIMEZONE,
      sort_by: params.sort_by ?? "created_at",
      sort_order: params.sort_order ?? "desc",
    }),
  )
  return normalizeUsagePage(payload, params)
}

function normalizeUsagePage(
  payload: unknown,
  params: ListUsageParams,
): PaginatedResponse<UsageLog> {
  if (Array.isArray(payload)) {
    return {
      items: payload as UsageLog[],
      total: payload.length,
      page: params.page ?? 1,
      page_size: params.page_size ?? payload.length,
    }
  }

  if (!isRecord(payload)) {
    return {
      items: [],
      total: 0,
      page: params.page ?? 1,
      page_size: params.page_size ?? 20,
    }
  }

  const itemsSource = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.items)
      ? payload.items
      : []

  return {
    items: itemsSource as UsageLog[],
    total: toNumber(payload.total, itemsSource.length),
    page: toNumber(payload.page, params.page ?? 1),
    page_size: toNumber(payload.page_size, params.page_size ?? itemsSource.length),
  }
}

function buildQuery(values: Record<string, QueryValue | undefined>): Record<string, QueryValue> {
  const query: Record<string, QueryValue> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== "") {
      query[key] = value
    }
  }
  return query
}

function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

function toNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const usageApi = {
  getDashboardStats,
  getDashboardTrend,
  getDashboardModels,
  listUsage,
}
