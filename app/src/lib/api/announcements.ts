import { apiGet, apiPost } from "@/lib/api-client"

export type AnnouncementNotifyMode = "silent" | "popup"

export type UserAnnouncement = {
  id: number
  title: string
  content: string
  notify_mode: AnnouncementNotifyMode
  starts_at?: string | null
  ends_at?: string | null
  read_at?: string | null
  created_at: string
  updated_at: string
}

export function listAnnouncements(
  options: { unreadOnly?: boolean } = {},
): Promise<UserAnnouncement[]> {
  const query = options.unreadOnly ? { unread_only: 1 } : undefined
  return apiGet<UserAnnouncement[]>("/announcements", query).then((data) => data ?? [])
}

export function markAnnouncementRead(id: number): Promise<void> {
  return apiPost<{ message: string }>(`/announcements/${id}/read`).then(() => undefined)
}
