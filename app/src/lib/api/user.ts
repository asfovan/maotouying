import { apiGet, apiPut } from "@/lib/api-client"

export type UserProfile = {
  id: number
  email: string
  username: string
  role: string
  balance: number
  status: string
  total_recharged: number
  created_at: string
  updated_at: string
  avatar_url?: string
  is_lawyer?: boolean
  subscription?: {
    is_vip: boolean
    vip_expires_at: string | null
  }
}

export type UpdateProfileRequest = {
  username?: string
  avatar_url?: string
}

export type ChangePasswordRequest = {
  old_password: string
  new_password: string
}

export function getProfile(): Promise<UserProfile> {
  return apiGet<UserProfile>("/user/profile", undefined, { timeoutMs: 8_000 })
}

export function updateProfile(req: UpdateProfileRequest): Promise<UserProfile> {
  return apiPut<UserProfile>("/user", req)
}

export function changePassword(req: ChangePasswordRequest): Promise<void> {
  return apiPut<void>("/user/password", req).then(() => undefined)
}

export const userApi = {
  getProfile,
  updateProfile,
  changePassword,
}
