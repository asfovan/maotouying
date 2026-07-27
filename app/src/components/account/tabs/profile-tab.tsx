import { FormEvent, useEffect, useState } from "react"
import {
  AlertTriangle,
  ChevronDown,
  Loader2,
  LogOut,
  Pencil,
  RefreshCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingState } from "@/components/ui/loading-state"
import * as userApi from "@/lib/api/user"
import { getErrorMessage } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { UserProfile } from "@/lib/api/user"

const PRIMARY_ACTION_CLASS =
  "bg-[#566B5F] text-white hover:bg-[#495C52] active:bg-[#415248]"

export function ProfileTab() {
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState("")
  const [savingName, setSavingName] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [oldPassword, setOldPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [changingPassword, setChangingPassword] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const setSettingsDialogOpen = useAppStore((state) => state.setSettingsDialogOpen)

  async function loadProfile() {
    setLoading(true)
    setError(null)

    try {
      const data = await useAuthStore.getState().refreshProfile({ silent: true, force: true })
      if (!data) {
        throw new Error(useAuthStore.getState().balanceError ?? "个人资料加载失败")
      }
      setProfile(data)
      setNameDraft(data.username)
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      setError(null)

      try {
        const data = await useAuthStore.getState().refreshProfile({ silent: true })
        if (!data) {
          throw new Error(useAuthStore.getState().balanceError ?? "个人资料加载失败")
        }
        if (!cancelled) {
          setProfile(data)
          setNameDraft(data.username)
        }
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err))
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleSaveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const trimmed = nameDraft.trim()
    if (trimmed.length < 1) {
      showToast("请输入昵称", "error")
      return
    }
    if (trimmed.length > 50) {
      showToast("昵称不能超过 50 个字符", "error")
      return
    }

    setSavingName(true)
    try {
      const updated = await userApi.updateProfile({ username: trimmed })
      setProfile(updated)
      useAuthStore.setState({ profile: updated })
      setNameDraft(updated.username)
      setEditingName(false)
      showToast("昵称已更新", "success")
    } catch (err) {
      showErrorToast(err)
    } finally {
      setSavingName(false)
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!oldPassword || !newPassword || !confirmPassword) {
      showToast("请填写完整密码信息", "error")
      return
    }
    if (newPassword.length < 6) {
      showToast("密码长度至少 6 位", "error")
      return
    }
    if (newPassword !== confirmPassword) {
      showToast("两次输入的新密码不一致", "error")
      return
    }
    if (newPassword === oldPassword) {
      showToast("新密码不能与旧密码相同", "error")
      return
    }

    setChangingPassword(true)
    try {
      await useAuthStore.getState().changePassword(oldPassword, newPassword)
    } catch (err) {
      showErrorToast(err)
      setChangingPassword(false)
    }
  }

  async function handleLogout() {
    setLoggingOut(true)
    try {
      const loggedOut = await useAuthStore.getState().logout()
      if (loggedOut) {
        setSettingsDialogOpen(false)
      } else {
        setLoggingOut(false)
      }
    } catch (err) {
      showErrorToast(err)
      setLoggingOut(false)
    }
  }

  if (loading) {
    return <LoadingState text="加载个人资料..." />
  }

  if (error) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-8 py-8">
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
          <div className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="outline" size="sm" className="mt-4" onClick={loadProfile}>
            <RefreshCw className="h-4 w-4" />
            重试
          </Button>
        </div>
      </div>
    )
  }

  if (!profile) {
    return <LoadingState text="暂无个人资料" />
  }

  const displayName = profile.username || profile.email

  return (
    <div className="px-8 pb-10">
      <section className="hidden border-b border-[#E7E5DE] pb-[14px] pt-6">
        <h3 className="text-sm font-medium">头像</h3>
        <div className="mt-4 flex items-center gap-4">
          <Avatar className="size-16">
            {profile.avatar_url ? (
              <AvatarImage src={profile.avatar_url} alt={displayName} />
            ) : null}
            <AvatarFallback className="bg-[#EFEEE9] text-lg text-foreground">
              {getInitial(displayName)}
            </AvatarFallback>
          </Avatar>
          <span className="text-xs text-muted-foreground">账户头像</span>
        </div>
      </section>

      <section className="border-b border-[#E7E5DE] pb-[14px] pt-6">
        <h3 className="text-sm font-medium">昵称</h3>
        {editingName ? (
          <form className="mt-3 flex w-full min-w-0 max-w-xl items-center gap-2" onSubmit={handleSaveName}>
            <Label htmlFor="profile-username" className="sr-only">
              昵称
            </Label>
            <Input
              id="profile-username"
              autoComplete="username"
              value={nameDraft}
              maxLength={50}
              disabled={savingName}
              className="w-[190px] max-w-[calc(100%-9rem)] shrink-0 text-xs"
              onChange={(event) => setNameDraft(event.target.value)}
            />
            <Button
              type="submit"
              size="sm"
              disabled={savingName}
              className={cn(PRIMARY_ACTION_CLASS, "text-xs")}
            >
              {savingName ? "保存中..." : "确认"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savingName}
              className="border-[#566B5F] text-xs text-[#566B5F] hover:bg-[#566B5F]/10 hover:text-[#566B5F]"
              onClick={() => {
                setNameDraft(profile.username)
                setEditingName(false)
              }}
            >
              取消
            </Button>
          </form>
        ) : (
          <div className="mt-3 flex min-w-0 items-center gap-1">
            <span className="min-w-0 truncate text-sm font-normal text-muted-foreground">
              {displayName}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              tooltip="编辑昵称"
              className="text-[#566B5F] hover:bg-[#566B5F]/10 hover:text-[#566B5F]"
              onClick={() => setEditingName(true)}
            >
              <Pencil className="h-4 w-4" />
            </Button>
          </div>
        )}
      </section>

      <section className="border-b border-[#E7E5DE] pb-[14px] pt-6">
        <h3 className="text-sm font-medium">邮箱</h3>
        <p className="mt-3 truncate text-sm text-muted-foreground">{profile.email}</p>
      </section>

      <Collapsible
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        className="border-b border-[#E7E5DE]"
      >
        <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 pb-[14px] pt-6 text-left">
          <div>
            <h3 className="text-sm font-medium">登录密码</h3>
            <p className="mt-2 text-xs text-muted-foreground">修改账户登录密码</p>
          </div>
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", passwordOpen && "rotate-180")} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <form className="space-y-4 pb-[14px]" onSubmit={handleChangePassword}>
            <div className="grid gap-4 md:grid-cols-3">
              <PasswordField
                id="old-password"
                label="旧密码"
                value={oldPassword}
                autoComplete="current-password"
                disabled={changingPassword}
                onChange={setOldPassword}
              />
              <PasswordField
                id="new-password"
                label="新密码"
                value={newPassword}
                autoComplete="new-password"
                disabled={changingPassword}
                onChange={setNewPassword}
              />
              <PasswordField
                id="confirm-new-password"
                label="确认新密码"
                value={confirmPassword}
                autoComplete="new-password"
                disabled={changingPassword}
                onChange={setConfirmPassword}
              />
            </div>
            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={changingPassword}
                className={cn(PRIMARY_ACTION_CLASS, "text-xs")}
              >
                {changingPassword ? "修改中..." : "确认修改"}
              </Button>
            </div>
          </form>
        </CollapsibleContent>
      </Collapsible>

      <div className="pt-6">
        <Button
          type="button"
          variant="secondary"
          disabled={loggingOut}
          className="rounded-full bg-[#ECEDE9] px-5 text-xs text-[#566B5F] shadow-none hover:bg-[#E2E5E0] hover:text-[#566B5F]"
          onClick={() => void handleLogout()}
        >
          {loggingOut ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <LogOut className="h-4 w-4" />
          )}
          {loggingOut ? "退出中..." : "退出登录"}
        </Button>
      </div>
    </div>
  )
}

interface PasswordFieldProps {
  id: string
  label: string
  value: string
  autoComplete: string
  disabled: boolean
  onChange: (value: string) => void
}

function PasswordField({
  id,
  label,
  value,
  autoComplete,
  disabled,
  onChange,
}: PasswordFieldProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input
        id={id}
        type="password"
        autoComplete={autoComplete}
        value={value}
        minLength={6}
        disabled={disabled}
        className="text-xs"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function getInitial(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    return "猫"
  }
  return trimmed.slice(0, 1).toUpperCase()
}
