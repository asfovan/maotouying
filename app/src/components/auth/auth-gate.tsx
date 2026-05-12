import { ReactNode, useEffect, useState } from "react"
import { ForgotPasswordView } from "@/components/auth/forgot-password-view"
import { LoginView } from "@/components/auth/login-view"
import { RegisterView } from "@/components/auth/register-view"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/stores/auth-store"

type AuthView = "login" | "register" | "forgot-password"

type AuthGateProps = {
  children: ReactNode
}

let hydratePromise: Promise<void> | null = null

export function AuthGate({ children }: AuthGateProps) {
  const status = useAuthStore((state) => state.status)
  const hasStoredSession = useAuthStore((state) =>
    Boolean(state.accessToken || state.refreshToken),
  )

  useEffect(() => {
    if (!hydratePromise) {
      hydratePromise = useAuthStore.getState().hydrate().catch((error) => {
        console.error("Failed to hydrate auth session:", error)
        useAuthStore.setState({
          status: "unauthenticated",
          error: getErrorMessage(error),
        })
      })
    }
  }, [])

  if (status === "idle" || (status === "authenticating" && hasStoredSession)) {
    return <FullscreenLoading />
  }

  if (status === "unauthenticated" || status === "authenticating") {
    return <AuthRouter />
  }

  return <>{children}</>
}

function AuthRouter() {
  const [view, setView] = useState<AuthView>("login")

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
    />
  )
}

function FullscreenLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
      加载中...
    </div>
  )
}
