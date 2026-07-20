import { useState } from "react"
import { AlertTriangle, Lock, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/loading-state"
import { usePublicSettings } from "@/hooks/use-public-settings"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import { enterWorkflow } from "@/lib/workflow-entry"
import { WORKFLOW_META } from "@/lib/workflow-meta"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useIsVip } from "@/stores/auth-store"
import { VipRequiredDialog } from "./vip-required-dialog"
import type { WorkflowConfig } from "@/lib/api/workflows"
import type { WorkflowMeta } from "@/lib/workflow-meta"

export function WorkflowsNav() {
  const { data: configs, isLoading, error, refresh } = useWorkflowConfigs()
  const { data: settings } = usePublicSettings()
  const isVip = useIsVip()
  const activeView = useAppStore((s) => s.activeView)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [pendingTitle, setPendingTitle] = useState<string | undefined>(undefined)

  const vipFeatureEnabled = settings?.vip_enabled !== false
  const membershipEnabled = settings?.membership_enabled !== false
  const items = (configs ?? []).flatMap((config) => {
    const meta = WORKFLOW_META[config.key]
    if (!meta) {
      return []
    }
    return [{ config, meta }]
  })

  function handleEnter(meta: WorkflowMeta, config: WorkflowConfig) {
    if (vipFeatureEnabled && config.vip_only && !isVip) {
      setPendingTitle(meta.title)
      setDialogOpen(true)
      return
    }
    enterWorkflow(meta.view)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        工作流
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-2">
        {isLoading && !configs ? (
          <LoadingState text="加载中..." />
        ) : error && !configs ? (
          <div className="flex flex-col items-center gap-3 px-3 py-6 text-center">
            <AlertTriangle className="h-5 w-5 text-destructive" />
            <p className="text-xs leading-5 text-muted-foreground">{error}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs leading-5 text-muted-foreground">
            暂无可用工作流
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {items.map(({ config, meta }) => {
              const Icon = meta.icon
              const locked = vipFeatureEnabled && config.vip_only && !isVip
              const active = activeView === meta.view
              return (
                <li key={config.key}>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onClick={() => handleEnter(meta, config)}
                    className={cn(
                      "group flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-[background-color,color,transform,box-shadow]",
                      active
                        ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                        : "text-foreground hover:bg-surface-hover",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
                    <span className="flex-1 truncate">{meta.title}</span>
                    {locked ? (
                      <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : null}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <VipRequiredDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        workflowTitle={pendingTitle}
        membershipEnabled={membershipEnabled}
      />
    </div>
  )
}
