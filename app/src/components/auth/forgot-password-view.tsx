import { FormEvent, useEffect, useState } from "react"
import { ArrowLeft, Loader2, Mail, RefreshCw, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  AuthBrand,
  AuthSurface,
  TurnstileWidget,
  type AuthSurfaceMode,
} from "@/components/auth/login-view"
import { usePublicSettings } from "@/hooks/use-public-settings"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"
import { showToast } from "@/stores/toast-store"

const COOLDOWN_SECONDS = 60

type Stage = "input" | "sent"

interface ForgotPasswordViewProps {
  onBackToLogin: () => void
  surface?: AuthSurfaceMode
}

export function ForgotPasswordView({
  onBackToLogin,
  surface = "fullscreen",
}: ForgotPasswordViewProps) {
  const { data: publicSettings, isLoading, error } = usePublicSettings()
  const [stage, setStage] = useState<Stage>("input")
  const [email, setEmail] = useState("")
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  const turnstileRequired =
    publicSettings?.turnstile_enabled === true && Boolean(publicSettings.turnstile_site_key)
  const canSubmit =
    email.trim().length > 0 &&
    !submitting &&
    !isLoading &&
    (!turnstileRequired || Boolean(turnstileToken))

  useEffect(() => {
    if (cooldown <= 0) {
      return
    }

    const timer = window.setInterval(() => {
      setCooldown((current) => Math.max(0, current - 1))
    }, 1000)

    return () => window.clearInterval(timer)
  }, [cooldown])

  async function submitForgotPassword() {
    if (!canSubmit) {
      showToast(
        turnstileRequired && !turnstileToken ? "请先完成安全验证" : "请输入邮箱",
        "error",
      )
      return
    }

    setSubmitting(true)
    try {
      await useAuthStore.getState().forgotPassword({
        email: email.trim(),
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
      })
      setStage("sent")
      setCooldown(COOLDOWN_SECONDS)
      showToast("重置链接已发送", "success")
    } catch (submitError) {
      showToast(getErrorMessage(submitError), "error")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await submitForgotPassword()
  }

  function handleResend() {
    if (cooldown > 0) {
      return
    }
    setStage("input")
    setTurnstileToken(null)
    setTurnstileResetKey((current) => current + 1)
  }

  if (stage === "sent") {
    return (
      <AuthSurface surface={surface}>
        <div className="w-full max-w-sm rounded-lg border bg-card p-6 shadow-sm">
          <AuthBrand />
          <h1 className="text-center text-base font-semibold">重置链接已发送</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            我们向 <span className="font-medium text-foreground">{email.trim()}</span>{" "}
            发送了一封邮件。请打开邮箱,点击邮件中的重置密码按钮,在浏览器里设置新密码,
            然后回到这里用新密码登录。
          </p>
          <p className="mt-3 text-xs text-muted-foreground">
            没收到?请检查垃圾邮件,或 60s 后重新发送。
          </p>
          <div className="mt-6 flex gap-2">
            <Button type="button" variant="outline" className="flex-1" onClick={onBackToLogin}>
              <ArrowLeft className="h-4 w-4" />
              返回登录
            </Button>
            <Button
              type="button"
              className="flex-1"
              disabled={cooldown > 0}
              onClick={handleResend}
            >
              <RefreshCw className="h-4 w-4" />
              {cooldown > 0 ? `${cooldown}s` : "重新发送"}
            </Button>
          </div>
        </div>
      </AuthSurface>
    )
  }

  return (
    <AuthSurface surface={surface}>
      <div className="w-full max-w-sm rounded-lg border bg-card p-6 shadow-sm">
        <AuthBrand />

        {error ? (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            无法加载安全配置:{error}
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <Label htmlFor="forgot-email" className="sr-only">
              邮箱
            </Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="forgot-email"
                type="email"
                autoComplete="email"
                placeholder="请输入邮箱地址"
                className="pl-8"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
          </div>

          {turnstileRequired && publicSettings?.turnstile_site_key ? (
            <TurnstileWidget
              key={turnstileResetKey}
              siteKey={publicSettings.turnstile_site_key}
              resetKey={turnstileResetKey}
              onVerify={setTurnstileToken}
              onExpire={() => setTurnstileToken(null)}
            />
          ) : null}

          <Button type="submit" className="w-full" disabled={!canSubmit}>
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            {submitting ? "发送中..." : "发送重置邮件"}
          </Button>
        </form>

        <div className="mt-5 flex justify-center text-sm">
          <button
            type="button"
            onClick={onBackToLogin}
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            返回登录
          </button>
        </div>
      </div>
    </AuthSurface>
  )
}
