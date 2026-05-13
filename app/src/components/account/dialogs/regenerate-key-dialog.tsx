import { Loader2, RotateCcw, TriangleAlert } from "lucide-react"
import * as accountStore from "@/lib/account-store"
import * as keysApi from "@/lib/api/keys"
import { getErrorMessage } from "@/lib/api-client"
import { saveLlmConfig } from "@/lib/project-store"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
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
import type { ApiKey } from "@/lib/api/keys"
import { useState } from "react"

const KEY_SYNC_SETTLE_MS = 100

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

      const current = useAppStore.getState().llmConfig
      const next = {
        ...current,
        apiKeys: {
          ...current.apiKeys,
          openai: rotatedKey.key,
          anthropic: rotatedKey.key,
        },
      }

      useAppStore.getState().setLlmConfig(next)
      await saveLlmConfig(next)
      await accountStore.setActiveKeyId(rotatedKey.id)
      await accountStore.setKeyCache([toKeyCacheEntry(rotatedKey)])

      window.dispatchEvent(
        new CustomEvent("auth:key-rotated", {
          detail: { source: "local" },
        }),
      )

      await new Promise((resolve) => setTimeout(resolve, KEY_SYNC_SETTLE_MS))

      showToast("已重新生成,本端 LLM 调用已切到新 KEY", "success")
      await onSuccess()
      onOpenChange(false)
    } catch (err) {
      showToast(getErrorMessage(err), "error")
    } finally {
      setLoading(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={loading ? undefined : onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <TriangleAlert className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <AlertDialogTitle>确定要重新生成 API Key 吗?</AlertDialogTitle>
              <AlertDialogDescription className="mt-2 leading-6">
                旧 KEY 将立即失效。所有正在使用此账号的桌面端、脚本、API 调用都会立刻收到
                401 错误。重新生成后,本端会自动切换到新 KEY。
              </AlertDialogDescription>
            </div>
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>取消</AlertDialogCancel>
          <AlertDialogAction onClick={handleConfirm} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
            {loading ? "生成中..." : "确认重新生成"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function toKeyCacheEntry(apiKey: ApiKey): accountStore.KeyCacheEntry {
  return {
    id: apiKey.id,
    name: apiKey.name,
    keyMasked: maskKey(apiKey.key),
    createdAt: apiKey.created_at,
  }
}

function maskKey(plain: string): string {
  if (!plain || plain.length <= 8) {
    return "***"
  }
  return `${plain.slice(0, 3)}***${plain.slice(-4)}`
}
