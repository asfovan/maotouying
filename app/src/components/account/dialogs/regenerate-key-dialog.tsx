import { KeyRound, Loader2 } from "lucide-react"
import * as keysApi from "@/lib/api/keys"
import { applyManagedGatewayKey } from "@/lib/account-key-sync"
import { showErrorToast, showToast } from "@/stores/toast-store"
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
import { useState } from "react"
import { useAuthStore } from "@/stores/auth-store"

interface RegenerateKeyDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void | Promise<void>
}

export function RegenerateKeyDialog({
  open,
  onOpenChange,
  onSuccess,
}: RegenerateKeyDialogProps) {
  const [loading, setLoading] = useState(false)

  async function handleConfirm() {
    setLoading(true)
    try {
      const rotatedKey = await keysApi.regenerate()
      const userId = useAuthStore.getState().user?.id
      if (!userId) {
        throw new Error("需要登录后才能更新 API Key。")
      }
      await applyManagedGatewayKey(userId, rotatedKey, { rotatedSource: "local" })

      showToast("已重新生成,本端 LLM 调用已切到新 KEY", "success")
      await onSuccess()
      onOpenChange(false)
    } catch (err) {
      showErrorToast(err, { operation: "重新生成 API Key" })
    } finally {
      setLoading(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={loading ? undefined : onOpenChange}>
      <AlertDialogContent className="gap-0 bg-[#FAF9F5] p-0">
        <AlertDialogHeader className="gap-0 px-5 pt-5">
          <div className="flex items-center gap-2">
            <KeyRound className="size-4 text-[#566B5F]" />
            <AlertDialogTitle className="text-sm">重新生成 API Key</AlertDialogTitle>
          </div>
          <AlertDialogDescription className="mt-3 text-xs leading-5">
            重新生成后，旧 KEY 将立即失效，本端会自动切换到新 KEY。
          </AlertDialogDescription>
          <div className="mt-4 rounded-lg bg-[#FBF4F3] px-3 py-2.5 text-xs leading-5 text-[#9A4F47]">
            其他桌面端、脚本和 API 调用需要更新 KEY，否则会收到 401 错误。
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter className="mx-0 mb-0 mt-5 border-t-0 bg-transparent px-5 pb-5 pt-0">
          <AlertDialogCancel className="text-xs font-normal" disabled={loading}>
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            className="bg-[#FBF4F3] text-xs font-normal text-destructive hover:bg-[#F6E8E6]"
            onClick={handleConfirm}
            disabled={loading}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {loading ? "生成中..." : "确认"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
