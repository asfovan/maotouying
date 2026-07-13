import { TriangleAlert } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useToolBudgetDialogStore } from "@/stores/tool-budget-dialog-store"

export function ToolBudgetDialog() {
  const hardLimit = useToolBudgetDialogStore((state) => state.hardLimit)
  const close = useToolBudgetDialogStore((state) => state.close)

  return (
    <Dialog
      open={hardLimit !== null}
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <DialogContent
        className="z-[105] gap-6 rounded-lg border bg-card p-6 text-card-foreground shadow-2xl ring-0 sm:max-w-lg"
        overlayClassName="z-[105] bg-background/85 backdrop-blur-sm"
      >
        <DialogHeader className="gap-4 pr-8">
          <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <TriangleAlert className="size-5" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <DialogTitle className="text-lg leading-6 font-semibold">
              本轮工具调用已达到预算
            </DialogTitle>
            <DialogDescription className="leading-6">
              本次任务已使用 {hardLimit ?? 0} 轮工具调用。猫头鹰正在基于已获取的材料整理当前结果。若仍有未覆盖内容，可缩小范围后继续，或使用批量分析任务按 taskId 续跑。
            </DialogDescription>
          </div>
        </DialogHeader>
        <DialogFooter className="mx-0 mb-0 rounded-none border-0 bg-transparent p-0">
          <Button type="button" onClick={close}>
            知道了
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
