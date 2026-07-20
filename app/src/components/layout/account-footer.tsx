import { useState } from "react"
import { Loader2, LogOut, User } from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import type { AuthUser } from "@/lib/account-store"

export function AccountFooter() {
  const status = useAuthStore((s) => s.status)
  const user = useAuthStore((s) => s.user)
  const setLoginDialogOpen = useAuthStore((s) => s.setLoginDialogOpen)
  const logout = useAuthStore((s) => s.logout)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  const authenticated = status === "authenticated" && user !== null

  function handleOpenLogin() {
    setLoginDialogOpen(true)
  }

  function handleGoAccount() {
    setActiveView("account")
  }

  async function handleConfirmLogout() {
    setLoggingOut(true)
    try {
      await logout()
      setConfirmOpen(false)
    } finally {
      setLoggingOut(false)
    }
  }

  if (!authenticated) {
    return (
      <div className="border-t bg-transparent">
        <Button unstyled
          variant="ghost"
          type="button"
          onClick={handleOpenLogin}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <User className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1 truncate">未登录</span>
        </Button>
      </div>
    )
  }

  const displayName = getDisplayName(user)

  return (
    <>
      <div className="flex items-center gap-2 border-t bg-transparent px-3 py-2">
        <Button unstyled
          variant="ghost"
          type="button"
          onClick={handleGoAccount}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left text-sm text-foreground transition-colors hover:bg-surface-hover"
          tooltip={displayName}
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-foreground">
            {getInitial(displayName)}
          </span>
          <span className="min-w-0 flex-1 truncate">{displayName}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setConfirmOpen(true)}
        >
          <LogOut className="h-4 w-4" />
          登出
        </Button>
      </div>

      <AlertDialog
        open={confirmOpen}
        onOpenChange={loggingOut ? undefined : setConfirmOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <LogOut className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <AlertDialogTitle>确认登出?</AlertDialogTitle>
                <AlertDialogDescription className="mt-2 leading-6">
                  登出后需要重新登录才能继续使用账户、钱包、用量等功能。
                  本地案件数据不会受影响。
                </AlertDialogDescription>
              </div>
            </div>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loggingOut}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmLogout()} disabled={loggingOut}>
              {loggingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              {loggingOut ? "登出中..." : "确认登出"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function getDisplayName(user: AuthUser): string {
  const candidates = [user.displayName, user.username]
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
