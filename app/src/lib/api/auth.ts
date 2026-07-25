import { apiGet, apiPost } from "@/lib/api-client"
import type { AuthTokens, AuthUser } from "@/lib/account-store"

export type PublicSettings = {
  registration_enabled: boolean
  email_verify_enabled: boolean
  registration_email_suffix_whitelist: string[]
  invitation_code_enabled: boolean
  promo_code_enabled: boolean
  turnstile_enabled: boolean
  turnstile_site_key?: string
  password_reset_enabled?: boolean
  site_name?: string
  vip_enabled?: boolean
  membership_enabled?: boolean
  contact_info?: string
  [key: string]: unknown
}

export type LoginResponse = {
  access_token: string
  refresh_token: string
  expires_in: number
  token_type: string
  user: AuthUser
  workflow_entitlement?: string
}

export type AuthSnapshot = {
  user: AuthUser
  workflowEntitlement?: string
}

export type RefreshResponse = Pick<
  LoginResponse,
  "access_token" | "refresh_token" | "expires_in"
> & Partial<Pick<LoginResponse, "user" | "workflow_entitlement">>

type TokenResponse = Pick<LoginResponse, "access_token" | "refresh_token" | "expires_in">

type CurrentUserResponse = AuthUser & {
  workflow_entitlement?: string
}

export type TwoFactorChallenge = {
  requires_2fa: true
  temp_token: string
  user_email_masked: string
}

export type RegisterRequest = {
  email: string
  verify_code: string
  password: string
  is_lawyer?: boolean
  turnstile_token?: string
  promo_code?: string
  invitation_code?: string
}

export type LoginRequest = {
  email: string
  password: string
  turnstile_token?: string
}

export type ForgotPasswordRequest = {
  email: string
  turnstile_token?: string
}

export type ForgotPasswordResponse = {
  message: string
}

type VerifyCodeRequest = {
  email: string
  turnstile_token?: string
}

export function getPublicSettings(): Promise<PublicSettings> {
  return apiGet<PublicSettings>("/settings/public", undefined, { skipAuth: true })
}

export function sendVerifyCode(
  email: string,
  turnstileToken?: string,
): Promise<{ countdown: number }> {
  const body: VerifyCodeRequest = {
    email,
    ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
  }
  return apiPost<{ countdown: number }>("/auth/send-verify-code", body, { skipAuth: true })
}

export function register(req: RegisterRequest): Promise<LoginResponse> {
  return apiPost<LoginResponse>("/auth/register", req, { skipAuth: true })
}

export function login(req: LoginRequest): Promise<LoginResponse | TwoFactorChallenge> {
  return apiPost<LoginResponse | TwoFactorChallenge>("/auth/login", req, { skipAuth: true })
}

export function forgotPassword(req: ForgotPasswordRequest): Promise<ForgotPasswordResponse> {
  return apiPost<ForgotPasswordResponse>("/auth/forgot-password", req, { skipAuth: true })
}

export async function refresh(refreshToken: string): Promise<RefreshResponse & { tokens: AuthTokens }> {
  const response = await apiPost<RefreshResponse>(
    "/auth/refresh",
    { refresh_token: refreshToken },
    { skipAuth: true, retryOn401: false },
  )
  return { ...response, tokens: tokensFromLoginResponse(response) }
}

export function logout(refreshToken?: string): Promise<void> {
  return apiPost<void>(
    "/auth/logout",
    refreshToken ? { refresh_token: refreshToken } : undefined,
    { retryOn401: false },
  )
}

export async function me(): Promise<AuthSnapshot> {
  const response = await apiGet<CurrentUserResponse>("/auth/me", undefined, { timeoutMs: 8_000 })
  const { workflow_entitlement: workflowEntitlement, ...user } = response
  return {
    user: user as AuthUser,
    workflowEntitlement,
  }
}

export function tokensFromLoginResponse(response: TokenResponse): AuthTokens {
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    expiresAt: Date.now() + response.expires_in * 1000,
  }
}

export function isTwoFactorChallenge(
  response: LoginResponse | TwoFactorChallenge,
): response is TwoFactorChallenge {
  return "requires_2fa" in response && response.requires_2fa === true
}

export const authApi = {
  getPublicSettings,
  sendVerifyCode,
  register,
  login,
  forgotPassword,
  refresh,
  logout,
  me,
}
