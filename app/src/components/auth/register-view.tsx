import { FormEvent, useEffect, useMemo, useState } from "react"
import { ArrowLeft, Loader2, Mail, Send, UserPlus } from "lucide-react"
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
import * as authApi from "@/lib/api/auth"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { createAppError } from "@/lib/app-error"

const DEFAULT_COOLDOWN_SECONDS = 60

interface RegisterViewProps {
  onBackToLogin: () => void
  onClose?: () => void
  surface?: AuthSurfaceMode
}

export function RegisterView({
  onBackToLogin,
  onClose,
  surface = "fullscreen",
}: RegisterViewProps) {
  const { data: publicSettings, isLoading, error } = usePublicSettings()
  const [email, setEmail] = useState("")
  const [verifyCode, setVerifyCode] = useState("")
  const [password, setPassword] = useState("")
  const [passwordConfirm, setPasswordConfirm] = useState("")
  const [invitationCode, setInvitationCode] = useState("")
  const [promoCode, setPromoCode] = useState("")
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)
  const [sendingCode, setSendingCode] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  const registrationDisabled = publicSettings?.registration_enabled === false
  const invitationRequired = publicSettings?.invitation_code_enabled === true
  const promoEnabled = publicSettings?.promo_code_enabled === true
  const turnstileRequired =
    publicSettings?.turnstile_enabled === true && Boolean(publicSettings.turnstile_site_key)

  const emailValid = useMemo(() => /\S+@\S+\.\S+/.test(email.trim()), [email])
  const canSendCode =
    emailValid &&
    cooldown === 0 &&
    !sendingCode &&
    !registrationDisabled &&
    (!turnstileRequired || Boolean(turnstileToken))
  const canSubmit =
    emailValid &&
    verifyCode.trim().length === 6 &&
    password.length >= 6 &&
    passwordConfirm.length >= 6 &&
    !registrationDisabled &&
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

  async function handleSendCode() {
    if (!canSendCode) {
      showToast(
        turnstileRequired && !turnstileToken ? "请先完成安全验证" : "请输入有效邮箱",
        "error",
      )
      return
    }

    setSendingCode(true)
    try {
      const response = await authApi.sendVerifyCode(email.trim(), turnstileToken ?? undefined)
      setCooldown(response.countdown || DEFAULT_COOLDOWN_SECONDS)
      showToast("验证码已发送,请检查邮箱", "success")

      if (turnstileRequired) {
        setTurnstileToken(null)
        setTurnstileResetKey((current) => current + 1)
      }
    } catch (sendError) {
      showErrorToast(sendError)
    } finally {
      setSendingCode(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!canSubmit) {
      showErrorToast(createAppError("MISSING_CONFIG", "请完整填写注册信息。"))
      return
    }
    if (password !== passwordConfirm) {
      showErrorToast(createAppError("MISSING_CONFIG", "两次输入的密码不一致。"))
      return
    }
    if (invitationRequired && invitationCode.trim().length === 0) {
      showErrorToast(createAppError("MISSING_CONFIG", "请输入邀请码。"))
      return
    }

    setSubmitting(true)
    try {
      await useAuthStore.getState().register({
        email: email.trim(),
        verify_code: verifyCode.trim(),
        password,
        is_lawyer: true,
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
        ...(invitationCode.trim() ? { invitation_code: invitationCode.trim() } : {}),
        ...(promoCode.trim() ? { promo_code: promoCode.trim() } : {}),
      })
      onClose?.()
    } catch (submitError) {
      showErrorToast(submitError)
    } finally {
      setSubmitting(false)
    }
  }

  if (registrationDisabled) {
    return (
      <AuthSurface surface={surface}>
        <div className="w-full max-w-sm rounded-lg border bg-card p-6 shadow-sm">
          <AuthBrand />
          <h1 className="text-center text-base font-semibold">当前未开放注册</h1>
          <p className="mt-2 text-center text-sm text-muted-foreground">
            请使用已有账号登录,或联系管理员开通账号。
          </p>
          <Button type="button" variant="outline" className="mt-6 w-full" onClick={onBackToLogin}>
            <ArrowLeft className="h-4 w-4" />
            返回登录
          </Button>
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
            无法加载注册配置:{error}
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <Label htmlFor="register-email" className="sr-only">
              邮箱
            </Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="register-email"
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

          <div className="space-y-2">
            <Label htmlFor="register-code" className="sr-only">
              验证码
            </Label>
            <div className="flex gap-2">
              <Input
                id="register-code"
                inputMode="numeric"
                placeholder="请输入 6 位验证码"
                value={verifyCode}
                onChange={(event) => setVerifyCode(event.target.value.trim())}
                maxLength={6}
                required
              />
              <Button
                type="button"
                variant="outline"
                className="w-32"
                disabled={!canSendCode || isLoading}
                onClick={handleSendCode}
              >
                {sendingCode ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {sendingCode
                  ? "发送中..."
                  : cooldown > 0
                    ? `${cooldown}s`
                    : "发送验证码"}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="register-password" className="sr-only">
              登录密码
            </Label>
            <Input
              id="register-password"
              type="password"
              autoComplete="new-password"
              placeholder="请输入登录密码(至少 6 位)"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={6}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="register-password-confirm" className="sr-only">
              确认密码
            </Label>
            <Input
              id="register-password-confirm"
              type="password"
              autoComplete="new-password"
              placeholder="请再次输入密码"
              value={passwordConfirm}
              onChange={(event) => setPasswordConfirm(event.target.value)}
              minLength={6}
              required
            />
          </div>

          {invitationRequired ? (
            <div className="space-y-2">
              <Label htmlFor="register-invitation" className="sr-only">
                邀请码
              </Label>
              <Input
                id="register-invitation"
                placeholder="请输入邀请码"
                value={invitationCode}
                onChange={(event) => setInvitationCode(event.target.value)}
                required
              />
            </div>
          ) : null}

          {promoEnabled ? (
            <div className="space-y-2">
              <Label htmlFor="register-promo" className="sr-only">
                优惠码
              </Label>
              <Input
                id="register-promo"
                placeholder="优惠码(可选)"
                value={promoCode}
                onChange={(event) => setPromoCode(event.target.value)}
              />
            </div>
          ) : null}

          <Button type="submit" className="w-full" disabled={submitting || !canSubmit || isLoading}>
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            {submitting ? "创建中..." : "创建账号并登录"}
          </Button>
        </form>

        <div className="mt-5 flex justify-center text-sm">
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={onBackToLogin}
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            返回登录
          </Button>
        </div>
      </div>
    </AuthSurface>
  )
}
