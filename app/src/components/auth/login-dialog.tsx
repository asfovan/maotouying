import { useEffect, useState } from "react"
import { ForgotPasswordView } from "@/components/auth/forgot-password-view"
import { LoginView } from "@/components/auth/login-view"
import { RegisterView } from "@/components/auth/register-view"
import { Dialog, DialogBody, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useAuthStore } from "@/stores/auth-store"

type LoginDialogView = "login" | "register" | "forgot-password"

export function LoginDialog() {
  const open = useAuthStore((state) => state.loginDialogOpen)
  const setOpen = useAuthStore((state) => state.setLoginDialogOpen)
  const status = useAuthStore((state) => state.status)
  const [view, setView] = useState<LoginDialogView>("login")

  useEffect(() => {
    if (open) {
      setView("login")
    }
  }, [open])

  useEffect(() => {
    if (open && status === "authenticated") {
      setOpen(false)
    }
  }, [open, setOpen, status])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        size="sm"
        className="gap-0 bg-transparent p-0 ring-0"
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">登录猫头鹰</DialogTitle>
        <DialogBody>
          {view === "login" ? (
            <LoginView
              surface="embedded"
              onGoRegister={() => setView("register")}
              onGoForgotPassword={() => setView("forgot-password")}
              onClose={() => setOpen(false)}
            />
          ) : null}
          {view === "register" ? (
            <RegisterView
              surface="embedded"
              onBackToLogin={() => setView("login")}
              onClose={() => setOpen(false)}
            />
          ) : null}
          {view === "forgot-password" ? (
            <ForgotPasswordView
              surface="embedded"
              onBackToLogin={() => setView("login")}
            />
          ) : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
