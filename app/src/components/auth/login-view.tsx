import { FormEvent, useEffect, useRef, useState } from "react"
import { AlertTriangle, Loader2, LockKeyhole, LogIn, Mail, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { usePublicSettings } from "@/hooks/use-public-settings"
import { getErrorMessage } from "@/lib/api-client"
import { TwoFactorRequiredError, useAuthStore } from "@/stores/auth-store"
import { showErrorToast } from "@/stores/toast-store"
import { createAppError } from "@/lib/app-error"
import { cn } from "@/lib/utils"
import brandLogoUrl from "../../../src-tauri/icons/icon.png"

type TurnstileTheme = "light" | "dark" | "auto"

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string
      theme?: TurnstileTheme
      callback: (token: string) => void
      "expired-callback": () => void
      "error-callback": () => void
    },
  ) => string
  remove: (widgetId: string) => void
}

export type AuthSurfaceMode = "fullscreen" | "embedded"

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let turnstileScriptPromise: Promise<void> | null = null

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) {
    return Promise.resolve()
  }

  if (turnstileScriptPromise) {
    return turnstileScriptPromise
  }

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]',
    )

    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true })
      existing.addEventListener("error", () => reject(new Error("Turnstile 加载失败")), {
        once: true,
      })
      return
    }

    const script = document.createElement("script")
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error("Turnstile 加载失败"))
    document.head.appendChild(script)
  })

  return turnstileScriptPromise
}

interface TurnstileWidgetProps {
  siteKey: string
  resetKey?: number
  onVerify: (token: string) => void
  onExpire: () => void
}

export function TurnstileWidget({
  siteKey,
  resetKey = 0,
  onVerify,
  onExpire,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const widgetIdRef = useRef<string | null>(null)
  const onVerifyRef = useRef(onVerify)
  const onExpireRef = useRef(onExpire)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    onVerifyRef.current = onVerify
    onExpireRef.current = onExpire
  }, [onExpire, onVerify])

  useEffect(() => {
    let cancelled = false

    async function renderWidget() {
      setError(null)

      try {
        await loadTurnstileScript()
        if (cancelled || !containerRef.current || !window.turnstile) {
          return
        }

        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: "auto",
          callback: (token) => onVerifyRef.current(token),
          "expired-callback": () => onExpireRef.current(),
          "error-callback": () => {
            onExpireRef.current()
            setError("安全验证失败,请重试")
          },
        })
      } catch (loadError) {
        if (!cancelled) {
          setError(getErrorMessage(loadError))
        }
      }
    }

    void renderWidget()

    return () => {
      cancelled = true
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current)
      }
      widgetIdRef.current = null
      if (containerRef.current) {
        containerRef.current.innerHTML = ""
      }
    }
  }, [resetKey, siteKey])

  return (
    <div className="space-y-2">
      <Label className="text-sm">安全验证</Label>
      <div className="min-h-16 rounded-lg border bg-muted p-2">
        <div ref={containerRef} />
        {error ? (
          <p className="flex items-center gap-1.5 text-xs text-destructive">
            <AlertTriangle className="h-3.5 w-3.5" />
            {error}
          </p>
        ) : null}
      </div>
    </div>
  )
}

interface LoginViewProps {
  onGoRegister: () => void
  onGoForgotPassword: () => void
  onClose?: () => void
  surface?: AuthSurfaceMode
  initialEmail?: string
  emailLocked?: boolean
  notice?: string | null
  onUseAnotherAccount?: () => void | Promise<void>
}

export function LoginView({
  onGoRegister,
  onGoForgotPassword,
  onClose,
  surface = "fullscreen",
  initialEmail = "",
  emailLocked = false,
  notice,
  onUseAnotherAccount,
}: LoginViewProps) {
  const { data: publicSettings, isLoading: settingsLoading, error: settingsError } = usePublicSettings()
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState("")
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [twoFactorBlocked, setTwoFactorBlocked] = useState(false)

  const turnstileRequired =
    publicSettings?.turnstile_enabled === true && Boolean(publicSettings.turnstile_site_key)
  const canSubmit =
    email.trim().length > 0 &&
    password.length >= 6 &&
    (!turnstileRequired || Boolean(turnstileToken)) &&
    !settingsLoading

  useEffect(() => {
    setEmail(initialEmail)
  }, [initialEmail])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTwoFactorBlocked(false)

    if (!canSubmit) {
      showErrorToast(createAppError("MISSING_CONFIG", "请填写邮箱和至少 6 位登录密码。"))
      return
    }

    setSubmitting(true)
    try {
      await useAuthStore.getState().login(
        email.trim(),
        password,
        turnstileToken ?? undefined,
      )
      onClose?.()
    } catch (error) {
      if (error instanceof TwoFactorRequiredError) {
        setTwoFactorBlocked(true)
      } else {
        showErrorToast(error)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthSurface surface={surface}>
      <div className="w-full max-w-sm rounded-lg border bg-card p-6 shadow-sm">
        <AuthBrand />

        {twoFactorBlocked ? (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <div className="flex gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <p className="font-medium">检测到该账号已开启 2FA</p>
                <p className="mt-1 text-xs leading-5">
                  本端暂未支持二次验证。请回 web 端关闭 2FA 后再来登录。
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => setTwoFactorBlocked(false)}
                >
                  我知道了
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {settingsError ? (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            无法加载安全配置:{settingsError}
          </div>
        ) : null}

        {notice ? (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
            {notice}
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <Label htmlFor="login-email" className="sr-only">
              邮箱
            </Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="请输入邮箱地址"
                className="pl-8"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                readOnly={emailLocked}
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="login-password" className="sr-only">
              密码
            </Label>
            <div className="relative">
              <LockKeyhole className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder="请输入登录密码"
                className="pl-8"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={6}
                required
              />
            </div>
          </div>

          {turnstileRequired && publicSettings?.turnstile_site_key ? (
            <TurnstileWidget
              siteKey={publicSettings.turnstile_site_key}
              onVerify={setTurnstileToken}
              onExpire={() => setTurnstileToken(null)}
            />
          ) : null}

          <Button type="submit" className="w-full" disabled={submitting || !canSubmit}>
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogIn className="h-4 w-4" />
            )}
            {submitting ? "登录中..." : settingsLoading ? "加载中..." : "登录"}
          </Button>
        </form>

        <div className="mt-5 flex items-center justify-between gap-3 text-sm">
          {!emailLocked ? (
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={onGoRegister}
              className={cn(
                "text-emphasis underline-offset-4 hover:underline",
                submitting && "pointer-events-none opacity-50",
              )}
            >
              注册
            </Button>
          ) : <span />}
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={onGoForgotPassword}
            className={cn(
              "text-muted-foreground underline-offset-4 hover:text-foreground hover:underline",
              submitting && "pointer-events-none opacity-50",
            )}
          >
            忘记密码?
          </Button>
        </div>
        {emailLocked && onUseAnotherAccount ? (
          <Button
            unstyled
            type="button"
            className="mt-4 w-full text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={() => void onUseAnotherAccount()}
          >
            使用其他账号
          </Button>
        ) : null}
      </div>
    </AuthSurface>
  )
}

interface AuthSurfaceProps {
  children: React.ReactNode
  surface?: AuthSurfaceMode
}

export function AuthSurface({ children, surface = "fullscreen" }: AuthSurfaceProps) {
  if (surface === "embedded") {
    return <div className="w-full">{children}</div>
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-app-canvas px-4 py-8">
      <div className="flex w-full justify-center">{children}</div>
    </div>
  )
}

export function AuthBrand() {
  return (
    <div className="mb-6 flex items-center justify-center gap-3">
      <img src={brandLogoUrl} alt="猫头鹰" className="size-12 rounded-lg" />
      <div className="text-left">
        <p className="text-base font-semibold leading-tight">猫头鹰</p>
        <p className="text-xs text-muted-foreground">律师 AI 工作台</p>
      </div>
    </div>
  )
}
