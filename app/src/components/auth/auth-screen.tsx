import { useEffect, useState } from "react"
import { AlertTriangle, Loader2, RefreshCw, RotateCcw } from "lucide-react"
import { ForgotPasswordView } from "@/components/auth/forgot-password-view"
import { LoginView } from "@/components/auth/login-view"
import { RegisterView } from "@/components/auth/register-view"
import { Button } from "@/components/ui/button"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast } from "@/stores/toast-store"

type AuthScreenView = "login" | "register" | "forgot-password"

export function AuthScreen() {
  const reason = useAuthStore((state) => state.gateReason)
  const error = useAuthStore((state) => state.error)
  const lockedUser = useAuthStore((state) => state.lockedUser)
  const status = useAuthStore((state) => state.status)
  const [view, setView] = useState<AuthScreenView>("login")

  useEffect(() => {
    setView("login")
  }, [reason])

  if (reason === "missing-user") {
    return <MissingIdentityRecovery error={error} busy={status === "authenticating"} />
  }

  if (view === "register") {
    return <RegisterView onBackToLogin={() => setView("login")} />
  }
  if (view === "forgot-password") {
    return <ForgotPasswordView onBackToLogin={() => setView("login")} />
  }

  return (
    <LoginView
      onGoRegister={() => setView("register")}
      onGoForgotPassword={() => setView("forgot-password")}
      initialEmail={lockedUser?.email}
      emailLocked={lockedUser !== null}
      notice={getAuthNotice(reason, error)}
      onUseAnotherAccount={lockedUser ? handleUseAnotherAccount : undefined}
    />
  )
}

async function handleUseAnotherAccount() {
  try {
    await useAuthStore.getState().useAnotherAccount()
  } catch (error) {
    showErrorToast(error)
  }
}

function MissingIdentityRecovery({ error, busy }: { error: string | null; busy: boolean }) {
  async function retry() {
    try {
      await useAuthStore.getState().recoverCachedSession()
    } catch (retryError) {
      showErrorToast(retryError)
    }
  }

  async function loginAgain() {
    try {
      await useAuthStore.getState().discardCachedSession()
    } catch (discardError) {
      showErrorToast(discardError)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-app-canvas px-4 py-8">
      <div className="w-full max-w-sm rounded-lg border bg-card p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
            <AlertTriangle className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="font-semibold">需要恢复账号信息</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              本机保存了登录凭据，但缺少对应账号身份。为避免把配置写入错误账号，工作台暂未打开。
            </p>
          </div>
        </div>
        {error ? (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
            {getErrorMessage(new Error(error))}
          </p>
        ) : null}
        <div className="mt-6 flex flex-col gap-2">
          <Button type="button" onClick={() => void retry()} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {busy ? "正在恢复..." : "联网恢复账号"}
          </Button>
          <Button type="button" variant="outline" onClick={() => void loginAgain()} disabled={busy}>
            <RotateCcw className="size-4" />
            重新登录
          </Button>
        </div>
      </div>
    </div>
  )
}

function getAuthNotice(
  reason: ReturnType<typeof useAuthStore.getState>["gateReason"],
  error: string | null,
): string | null {
  if (error) return error
  switch (reason) {
    case "logout":
      return "已安全退出登录。"
    case "session-expired":
      return "登录状态已失效，请重新登录后重试。"
    case "password-changed":
      return "密码已修改，请使用新密码重新登录。"
    case "missing-user":
      return "需要联网恢复账号信息。"
    case "initial":
      return null
  }
}
