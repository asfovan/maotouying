import { Crown } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAppStore } from "@/stores/app-store"

interface VipRequiredDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workflowTitle?: string
  membershipEnabled: boolean
}

export function VipRequiredDialog({
  open,
  onOpenChange,
  workflowTitle,
  membershipEnabled,
}: VipRequiredDialogProps) {
  const setActiveView = useAppStore((s) => s.setActiveView)

  function handleGoMembership() {
    // TODO(F-P3): switch to setAccountTab("membership") once membership tab is implemented.
    setActiveView("account")
    onOpenChange(false)
  }

  const title = workflowTitle ? `开通 VIP 才能使用「${workflowTitle}」` : "开通 VIP"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
              <Crown className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription className="mt-2 leading-6">
                VIP 套餐解锁全部官方工作流(合同审查、证据册、时间线等)。
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          {membershipEnabled ? (
            <Button type="button" onClick={handleGoMembership}>
              <Crown className="h-4 w-4" />
              去开通会员
            </Button>
          ) : (
            <Button type="button" disabled>
              暂未开放,请联系管理员
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
