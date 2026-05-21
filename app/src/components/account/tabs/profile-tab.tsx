import { FormEvent, useEffect, useState } from "react"
import {
  AlertTriangle,
  ChevronDown,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingState } from "@/components/ui/loading-state"
import * as userApi from "@/lib/api/user"
import { getErrorMessage } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/stores/auth-store"
import { showToast } from "@/stores/toast-store"
import type { UserProfile } from "@/lib/api/user"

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

  async function loadProfile() {
    setLoading(true)
    setError(null)

    try {
      const data = await userApi.getProfile()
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
        const data = await userApi.getProfile()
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
      setNameDraft(updated.username)
      setEditingName(false)
      showToast("昵称已更新", "success")
    } catch (err) {
      showToast(getErrorMessage(err), "error")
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
      showToast(getErrorMessage(err), "error")
      setChangingPassword(false)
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
    <div className="mx-auto max-w-3xl px-8 py-8">
      <section className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-start gap-4 border-b p-5">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-lg font-semibold text-primary">
            {getInitial(displayName)}
          </div>
          <div className="min-w-0 flex-1">
            {editingName ? (
              <form className="flex max-w-md flex-wrap items-center gap-2" onSubmit={handleSaveName}>
                <Label htmlFor="profile-username" className="sr-only">
                  昵称
                </Label>
                <Input
                  id="profile-username"
                  autoComplete="username"
                  value={nameDraft}
                  maxLength={50}
                  disabled={savingName}
                  onChange={(event) => setNameDraft(event.target.value)}
                />
                <Button type="submit" size="sm" disabled={savingName}>
                  {savingName ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  保存
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingName}
                  onClick={() => {
                    setNameDraft(profile.username)
                    setEditingName(false)
                  }}
                >
                  <X className="h-4 w-4" />
                  取消
                </Button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 truncate text-xl font-semibold">{displayName}</h3>
                <Button type="button" variant="ghost" size="sm" onClick={() => setEditingName(true)}>
                  <Pencil className="h-4 w-4" />
                  编辑昵称
                </Button>
              </div>
            )}
            <p className="mt-1 truncate text-sm text-muted-foreground">{profile.email}</p>
            {profile.is_lawyer === true ? (
              <div className="mt-2 inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs text-primary">
                猫头鹰法律助手
              </div>
            ) : null}
          </div>
        </div>

        <div className="grid gap-px bg-border md:grid-cols-2">
          <ProfileField label="账户 ID" value={String(profile.id)} />
          <ProfileField label="角色" value={profile.role} />
          <ProfileField label="状态" value={profile.status} />
          <ProfileField label="注册时间" value={formatDateTime(profile.created_at)} />
          <ProfileField label="当前余额" value={formatCurrency(profile.balance)} />
          <ProfileField label="累计充值" value={formatCurrency(profile.total_recharged)} />
        </div>

        <Collapsible open={passwordOpen} onOpenChange={setPasswordOpen}>
          <CollapsibleTrigger
            className={cn(
              "flex w-full items-center justify-between gap-3 p-5 text-left transition-colors hover:bg-muted/40",
              passwordOpen && "border-b bg-muted/20",
            )}
          >
            <span className="inline-flex items-center gap-2 text-sm font-medium">
              <KeyRound className="h-4 w-4 text-muted-foreground" />
              修改密码
            </span>
            <ChevronDown className={cn("h-4 w-4 transition-transform", passwordOpen && "rotate-180")} />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <form className="space-y-4 p-5" onSubmit={handleChangePassword}>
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
                <Button type="submit" disabled={changingPassword}>
                  {changingPassword ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="h-4 w-4" />
                  )}
                  确认修改
                </Button>
              </div>
            </form>
          </CollapsibleContent>
        </Collapsible>
      </section>
    </div>
  )
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 truncate text-sm font-medium">{value || "-"}</div>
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
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        autoComplete={autoComplete}
        value={value}
        minLength={6}
        disabled={disabled}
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

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0)
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "-"
  }
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date)
}
