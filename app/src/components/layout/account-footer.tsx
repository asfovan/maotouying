import { User } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import type { AuthUser } from "@/lib/account-store"
import type { UserProfile } from "@/lib/api/user"

interface AccountFooterProps {
  collapsed: boolean
}

export function AccountFooter({ collapsed }: AccountFooterProps) {
  const status = useAuthStore((s) => s.status)
  const user = useAuthStore((s) => s.user)
  const profile = useAuthStore((s) => s.profile)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setAccountTab = useAppStore((s) => s.setAccountTab)

  const authenticated = status === "authenticated" && user !== null
  const displayName = authenticated ? getDisplayName(user, profile) : "未登录"
  const actionLabel = `${displayName}，打开设置`

  function handleOpenSettings() {
    setAccountTab("profile")
    setActiveView("account")
  }

  return (
    <Button
      unstyled
      type="button"
      onClick={handleOpenSettings}
      aria-label={actionLabel}
      tooltip={collapsed ? actionLabel : undefined}
      tooltipSide="right"
      className={cn(
        "flex h-10 w-full min-w-0 items-center rounded-md text-left text-sm transition-colors hover:bg-surface-hover hover:text-foreground",
        collapsed ? "justify-center px-0" : "gap-2.5 px-2",
        authenticated ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <Avatar className="size-7">
        {authenticated && profile?.avatar_url ? (
          <AvatarImage src={profile.avatar_url} alt={displayName} />
        ) : null}
        <AvatarFallback className={cn(authenticated && "font-semibold text-foreground")}>
          {authenticated ? getInitial(displayName) : <User className="size-4" />}
        </AvatarFallback>
      </Avatar>
      {!collapsed ? (
        <span className="min-w-0 flex-1 truncate">{displayName}</span>
      ) : null}
    </Button>
  )
}

function getDisplayName(user: AuthUser, profile: UserProfile | null): string {
  const candidates = [profile?.username, user.displayName, user.username]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim()
    }
  }
  const emailPrefix = user.email.split("@")[0]
  return emailPrefix.length > 0 ? emailPrefix : user.email
}

function getInitial(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    return "榛"
  }
  return trimmed.slice(0, 1).toUpperCase()
}
