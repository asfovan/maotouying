import { invoke } from "@tauri-apps/api/core"
import { API_BASE_URL } from "@/lib/zhenguo-models"
import { useAuthStore } from "@/stores/auth-store"
import { isAssistantWindow, requestMainAuthRefresh } from "@/lib/shared-auth"
import type { AuthTokens } from "@/lib/account-store"
import type { AuthUser } from "@/lib/account-store"

type QueryValue = string | number | boolean

export type ApiOptions = {
  skipAuth?: boolean
  signal?: AbortSignal
  retryOn401?: boolean
  timeoutMs?: number
  timezone?: string
}

type ApiErrorInit = {
  status: number
  code: string | number
  message: string
  reason?: string
  metadata?: Record<string, unknown>
}

type StandardApiResponse = {
  code?: unknown
  message?: unknown
  data?: unknown
  reason?: unknown
  metadata?: unknown
}

type AccountApiInvokeResponse = {
  status: number
  statusText: string
  body: string
}

type AccountApiInvokeRequest = {
  method: string
  path: string
  query: Record<string, string>
  headers: Record<string, string>
  body?: unknown
  timeoutMs?: number
}

type TokenPayload = {
  access_token: string
  refresh_token: string
  expires_in: number
  user?: AuthUser
  workflow_entitlement?: string
}

function isAuthUserPayload(value: unknown): value is AuthUser {
  return isRecord(value)
    && typeof value.id === "number"
    && Number.isFinite(value.id)
    && typeof value.email === "string"
    && value.email.length > 0
    && typeof value.username === "string"
}

export class ApiError extends Error {
  status: number
  code: string | number
  reason?: string
  metadata?: Record<string, unknown>

  constructor(init: ApiErrorInit) {
    super(init.message)
    this.name = "ApiError"
    this.status = init.status
    this.code = init.code
    this.reason = init.reason
    this.metadata = init.metadata
  }
}

export const API_ERROR_MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: "邮箱或密码错误",
  EMAIL_EXISTS: "该邮箱已注册,请直接登录",
  EMAIL_VERIFY_REQUIRED: "请先获取邮箱验证码",
  VERIFY_CODE_INVALID: "验证码无效",
  VERIFY_CODE_EXPIRED: "验证码已过期,请重新发送",
  VERIFY_CODE_REQUIRED: "请先获取邮箱验证码",
  PASSWORD_REQUIRED: "请输入登录密码",
  PASSWORD_TOO_SHORT: "密码长度至少 6 位",
  EMAIL_DOMAIN_NOT_ALLOWED: "该邮箱后缀暂未开放注册",
  INVITATION_CODE_REQUIRED: "邀请码无效",
  INVITATION_CODE_INVALID: "邀请码无效",
  REGISTRATION_DISABLED: "当前未开放注册",
  RATE_LIMIT_EXCEEDED: "操作过于频繁,请稍后再试",
  TOKEN_EXPIRED: "登录已过期,请重新登录",
  INVALID_TOKEN: "登录已过期,请重新登录",
  SESSION_EXPIRED: "登录已过期,请重新登录",
  REFRESH_TOKEN_INVALID: "登录已过期,请重新登录",
  REFRESH_TOKEN_REUSED: "登录已过期,请重新登录",
  NETWORK_ERROR: "网络不可用,请检查连接",
  INCORRECT_OLD_PASSWORD: "旧密码不正确",
  PASSWORD_SAME_AS_OLD: "新密码不能与旧密码相同",
  USERNAME_TAKEN: "昵称已被占用",
  USERNAME_INVALID: "昵称格式不合法",
  KEY_REGENERATE_FAILED: "重新生成 API Key 失败,请稍后再试",
  KEY_NOT_FOUND: "API Key 不存在",
  PAYMENT_AMOUNT_OUT_OF_RANGE: "充值金额超出允许范围",
  PAYMENT_TYPE_DISABLED: "该支付方式暂未开放",
  PAYMENT_PROVIDER_ERROR: "支付通道异常,请稍后再试",
  ORDER_NOT_FOUND: "订单不存在",
  ORDER_NOT_PAYABLE: "订单状态不支持此操作",
  ORDER_EXPIRED: "订单已过期",
  REDEEM_CODE_INVALID: "兑换码无效",
  REDEEM_CODE_USED: "兑换码已被使用",
  REDEEM_CODE_EXPIRED: "兑换码已过期",
  INSUFFICIENT_BALANCE: "榛果API 可用余额不足，请先充值",
  REQUEST_TIMEOUT: "请求超时，请稍后重试",
  USAGE_DATE_RANGE_INVALID: "日期范围不合法",
  USAGE_RANGE_TOO_LARGE: "查询时间范围过大,请缩小后重试",
  KEY_ROTATED_REMOTE: "API Key 已在其他设备更新,已自动同步",
  LLM_UPSTREAM_ERROR: "LLM 服务暂时不可用,请稍后重试",
  ACCOUNT_DISABLED: "账户已被禁用,请联系客服",
  MAINTENANCE: "系统维护中,请稍后访问",
}

let refreshing: Promise<AuthTokens> | null = null
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000
const MIN_REQUEST_TIMEOUT_MS = 100
const MAX_REQUEST_TIMEOUT_MS = 120_000

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const mapped = API_ERROR_MESSAGES[String(error.code)]
    return mapped ?? toUserFacingErrorMessage(error.message)
  }
  if (error instanceof Error) {
    return toUserFacingErrorMessage(error.message)
  }
  return "请求失败,请稍后重试"
}

function toUserFacingErrorMessage(message: string): string {
  const trimmed = message.trim()
  if (trimmed && /[\u4e00-\u9fff]/.test(trimmed)) {
    return trimmed
  }
  return "请求失败,请稍后重试"
}

export function apiGet<T>(
  path: string,
  query?: Record<string, QueryValue>,
  options?: ApiOptions,
): Promise<T> {
  return request<T>("GET", path, options, undefined, query)
}

export function apiPost<T>(
  path: string,
  body?: unknown,
  options?: ApiOptions,
): Promise<T> {
  return request<T>("POST", path, options, body)
}

export function apiPut<T>(
  path: string,
  body?: unknown,
  options?: ApiOptions,
): Promise<T> {
  return request<T>("PUT", path, options, body)
}

export function apiDelete<T>(
  path: string,
  options?: ApiOptions,
): Promise<T> {
  return request<T>("DELETE", path, options)
}

async function request<T>(
  method: string,
  path: string,
  options: ApiOptions = {},
  body?: unknown,
  query?: Record<string, QueryValue>,
): Promise<T> {
  try {
    const response = await doFetch(method, path, options, body, query)

    if (
      response.status === 401 &&
      options.skipAuth !== true &&
      options.retryOn401 !== false
    ) {
      if (isAssistantWindow()) {
        const previousToken = useAuthStore.getState().accessToken
        await requestMainAuthRefresh()
        await useAuthStore.getState().reloadSharedSession()
        const nextToken = useAuthStore.getState().accessToken
        if (nextToken && nextToken !== previousToken) {
          return request<T>(method, path, { ...options, retryOn401: false }, body, query)
        }
        throw new ApiError({
          status: 401,
          code: "SESSION_EXPIRED",
          message: "登录已过期,请在主窗口重新登录",
        })
      }

      const authState = useAuthStore.getState()
      if (authState.refreshToken) {
        try {
          await ensureRefreshed()
          return request<T>(method, path, { ...options, retryOn401: false }, body, query)
        } catch (error) {
          if (error instanceof ApiError && error.code === "AUTH_STATE_CHANGED") {
            throw error
          }
          if (!shouldClearSessionAfterRefreshFailure(error)) {
            throw error
          }
          await useAuthStore.getState().clearSession()
        }
      } else if (authState.status === "authenticated" || authState.accessToken) {
        await authState.clearSession()
      }

      const authenticated = await useAuthStore
        .getState()
        .ensureAuthenticated("会话已过期,请重新登录")
      if (authenticated) {
        return request<T>(method, path, { ...options, retryOn401: false }, body, query)
      }

      dispatchLoggedOut()
      throw new ApiError({
        status: 401,
        code: "SESSION_EXPIRED",
        message: "登录已过期,请重新登录",
      })
    }

    return await readResponse<T>(response)
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === "INSUFFICIENT_BALANCE") {
        refreshBalanceAfterInsufficientResponse()
      }
      throw error
    }

    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "网络不可用,请检查连接",
    })
  }
}

function shouldClearSessionAfterRefreshFailure(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}

async function doFetch(
  method: string,
  path: string,
  options: ApiOptions,
  body?: unknown,
  query?: Record<string, QueryValue>,
): Promise<Response> {
  const headers = buildRequestHeaders(options, body)
  const timeoutMs = normalizeTimeoutMs(options.timeoutMs)

  if (isTauriRuntime()) {
    return invokeAccountApi(method, path, headers, timeoutMs, body, query)
  }

  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const abortFromCaller = () => controller.abort(options.signal?.reason)

  if (options.signal?.aborted) {
    abortFromCaller()
  } else {
    options.signal?.addEventListener("abort", abortFromCaller, { once: true })
  }

  try {
    return await fetch(buildUrl(path, query), {
      method,
      headers,
      signal: controller.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    if (timedOut) {
      throw new ApiError({
        status: 0,
        code: "REQUEST_TIMEOUT",
        message: "请求超时，请稍后重试",
      })
    }
    throw error
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener("abort", abortFromCaller)
  }
}

function buildRequestHeaders(options: ApiOptions, body?: unknown): Headers {
  const headers = new Headers()
  if (body !== undefined) {
    headers.set("Content-Type", "application/json")
  }
  headers.set("X-Timezone", options.timezone ?? getLocalTimezone())

  if (options.skipAuth !== true) {
    const token = useAuthStore.getState().accessToken
    if (token) {
      headers.set("Authorization", `Bearer ${token}`)
    }
  }

  return headers
}

async function invokeAccountApi(
  method: string,
  path: string,
  headers: Headers,
  timeoutMs: number,
  body?: unknown,
  query?: Record<string, QueryValue>,
): Promise<Response> {
  const request: AccountApiInvokeRequest = {
    method,
    path,
    query: stringifyQuery(query),
    headers: Object.fromEntries(headers.entries()),
    timeoutMs,
    ...(body === undefined ? {} : { body }),
  }
  const response = await invoke<AccountApiInvokeResponse>("account_api_request", { request })

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
  })
}

function stringifyQuery(query?: Record<string, QueryValue>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(query ?? {})) {
    result[key] = String(value)
  }
  return result
}

function normalizeTimeoutMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) {
    return DEFAULT_REQUEST_TIMEOUT_MS
  }
  if (!Number.isFinite(timeoutMs)) {
    return DEFAULT_REQUEST_TIMEOUT_MS
  }
  return Math.min(MAX_REQUEST_TIMEOUT_MS, Math.max(MIN_REQUEST_TIMEOUT_MS, Math.floor(timeoutMs)))
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

async function readResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) {
    return undefined as T
  }

  const payload = await readJson(response)
  if (!isRecord(payload)) {
    if (response.ok) {
      return payload as T
    }
    throw new ApiError({
      status: response.status,
      code: response.status,
      message: response.statusText,
    })
  }

  const standard = payload as StandardApiResponse
  if ("code" in standard) {
    if (standard.code === 0) {
      return standard.data as T
    }

    throw apiErrorFromPayload(response, standard)
  }

  if (response.ok) {
    return payload as T
  }

  throw new ApiError({
    status: response.status,
    code: response.status,
    message: typeof standard.message === "string" ? standard.message : response.statusText,
    reason: typeof standard.reason === "string" ? standard.reason : undefined,
    metadata: isRecord(standard.metadata) ? standard.metadata : undefined,
  })
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) {
    return undefined
  }

  try {
    return JSON.parse(text) as unknown
  } catch {
    if (response.ok) {
      return text
    }
    throw new ApiError({
      status: response.status,
      code: response.status,
      message: response.statusText,
    })
  }
}

function apiErrorFromPayload(response: Response, payload: StandardApiResponse): ApiError {
  return new ApiError({
    status: response.status,
    code: toErrorCode(payload.code, response.status),
    message: typeof payload.message === "string" ? payload.message : response.statusText,
    reason: typeof payload.reason === "string" ? payload.reason : undefined,
    metadata: isRecord(payload.metadata) ? payload.metadata : undefined,
  })
}

async function ensureRefreshed(): Promise<AuthTokens> {
  if (refreshing) {
    return refreshing
  }

  refreshing = doRefresh().finally(() => {
    refreshing = null
  })
  return refreshing
}

async function doRefresh(): Promise<AuthTokens> {
  const state = useAuthStore.getState()
  if (!state.refreshToken) {
    throw new ApiError({
      status: 401,
      code: "SESSION_EXPIRED",
      message: "登录已过期,请重新登录",
    })
  }
  const refreshToken = state.refreshToken
  const generation = state.generation
  const user = state.user

  const response = await doFetch(
    "POST",
    "/auth/refresh",
    {
      skipAuth: true,
      retryOn401: false,
    },
    { refresh_token: refreshToken },
  )

  const payload = await readResponse<unknown>(response)
  const tokens = tokensFromPayload(payload)
  const refreshPayload = payload as TokenPayload
  if (refreshPayload.user !== undefined && !isAuthUserPayload(refreshPayload.user)) {
    throw new ApiError({
      status: 500,
      code: "INVALID_REFRESH_RESPONSE",
      message: "登录续期返回的用户信息异常",
    })
  }
  const refreshedUser = refreshPayload.user ?? user
  const committed = await useAuthStore.getState().setSession(tokens, refreshedUser, {
    generation,
    refreshToken,
  }, refreshPayload.workflow_entitlement)
  if (!committed) {
    throw new ApiError({
      status: 401,
      code: "AUTH_STATE_CHANGED",
      message: "登录状态已变化，已忽略旧会话续期结果",
    })
  }
  return tokens
}

function tokensFromPayload(payload: unknown): AuthTokens {
  if (!isRecord(payload)) {
    throw new ApiError({
      status: 500,
      code: "INVALID_REFRESH_RESPONSE",
      message: "登录续期响应格式异常",
    })
  }

  const candidate = payload as Partial<TokenPayload>
  if (
    typeof candidate.access_token !== "string" ||
    typeof candidate.refresh_token !== "string" ||
    typeof candidate.expires_in !== "number" ||
    !Number.isFinite(candidate.expires_in)
  ) {
    throw new ApiError({
      status: 500,
      code: "INVALID_REFRESH_RESPONSE",
      message: "登录续期响应格式异常",
    })
  }

  return {
    accessToken: candidate.access_token,
    refreshToken: candidate.refresh_token,
    expiresAt: Date.now() + candidate.expires_in * 1000,
  }
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const normalizedPath = path.startsWith("/") ? path.slice(1) : path
  const url = new URL(normalizedPath, `${API_BASE_URL}/`)

  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, String(value))
  }

  return url.toString()
}

function getLocalTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

function toErrorCode(code: unknown, fallback: number): string | number {
  if (typeof code === "string" || typeof code === "number") {
    return code
  }
  return fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function dispatchLoggedOut(): void {
  if (typeof window === "undefined") {
    return
  }
  window.dispatchEvent(new CustomEvent("auth:logged-out"))
}

function refreshBalanceAfterInsufficientResponse(): void {
  void import("@/stores/auth-store")
    .then(({ useAuthStore }) => useAuthStore.getState().refreshProfile({
      silent: true,
      force: true,
    }))
    .catch(() => {
      // The original request error remains the user-facing result.
    })
}
