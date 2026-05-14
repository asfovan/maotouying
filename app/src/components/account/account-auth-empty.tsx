import { LogIn } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuthStore } from "@/stores/auth-store"
import { cn } from "@/lib/utils"

interface AccountAuthEmptyProps {
  compact?: boolean
}

export function AccountAuthEmpty({ compact = false }: AccountAuthEmptyProps) {
  const setLoginDialogOpen = useAuthStore((s) => s.setLoginDialogOpen)

  function handleLogin() {
    setLoginDialogOpen(true)
  }

  if (compact) {
    return (
      <div className="flex flex-col items-start gap-3 px-3 py-4 text-sm">
        <p className="text-muted-foreground">请先登录后查看账户信息。</p>
        <Button type="button" size="sm" onClick={handleLogin}>
          <LogIn className="h-4 w-4" />
          去登录
        </Button>
      </div>
    )
  }

  return (
    <div className={cn("mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center")}>
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <LogIn className="h-6 w-6" />
      </div>
      <h3 className="mt-4 text-base font-semibold">请先登录</h3>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        登录后可查看个人资料、API Key、钱包、兑换码、用量等账户信息。
      </p>
      <Button type="button" className="mt-6" onClick={handleLogin}>
        <LogIn className="h-4 w-4" />
        去登录
      </Button>
    </div>
  )
}
