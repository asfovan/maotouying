import { useState } from "react"
import { AlertTriangle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/loading-state"
import { usePublicSettings } from "@/hooks/use-public-settings"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import { enterWorkflow } from "@/lib/workflow-entry"
import { WORKFLOW_META } from "@/lib/workflow-meta"
import { useIsVip } from "@/stores/auth-store"
import { VipRequiredDialog } from "./vip-required-dialog"
import { WorkflowCard } from "./workflow-card"
import type { WorkflowConfig } from "@/lib/api/workflows"
import type { WorkflowMeta } from "@/lib/workflow-meta"

export function WorkflowsView() {
  const { data: configs, isLoading, error, refresh } = useWorkflowConfigs()
  const { data: settings } = usePublicSettings()
  const isVip = useIsVip()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [pendingTitle, setPendingTitle] = useState<string | undefined>(undefined)

  const vipFeatureEnabled = settings?.vip_enabled !== false
  const membershipEnabled = settings?.membership_enabled !== false
  const workflowItems = (configs ?? []).flatMap((config) => {
    const meta = WORKFLOW_META[config.key]
    if (!meta) {
      if (import.meta.env.DEV) {
        console.warn(`Missing WORKFLOW_META for key: ${config.key}`)
      }
      return []
    }

    return [{ config, meta }]
  })

  function handleCardEnter(meta: WorkflowMeta, config: WorkflowConfig) {
    if (vipFeatureEnabled && config.vip_only && !isVip) {
      setPendingTitle(meta.title)
      setDialogOpen(true)
      return
    }
    enterWorkflow(meta.view)
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="shrink-0 border-b bg-muted/20 px-6 py-4">
        <h2 className="text-lg font-semibold">工作流</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          官方出品的法律 AI 能力,选择卡片进入对应工作面板。
        </p>
      </header>

      <main className="min-h-0 flex-1 overflow-auto px-6 py-6">
        {isLoading && !configs ? (
          <LoadingState text="加载工作流..." />
        ) : error && !configs ? (
          <ErrorState message={error} onRetry={() => void refresh()} />
        ) : workflowItems.length === 0 ? (
          <EmptyState onRetry={() => void refresh()} />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {workflowItems.map(({ config, meta }) => {
              const locked = vipFeatureEnabled && config.vip_only && !isVip
              return (
                <WorkflowCard
                  key={config.key}
                  meta={meta}
                  config={config}
                  locked={locked}
                  onEnter={() => handleCardEnter(meta, config)}
                />
              )
            })}
          </div>
        )}
      </main>

      <VipRequiredDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        workflowTitle={pendingTitle}
        membershipEnabled={membershipEnabled}
      />
    </div>
  )
}

function EmptyState({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center text-center">
      <h3 className="text-base font-semibold">暂无可用工作流</h3>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        当前没有启用的工作流配置,请稍后重试或联系管理员。
      </p>
      <Button type="button" variant="outline" className="mt-6" onClick={onRetry}>
        <RefreshCw className="h-4 w-4" />
        重试
      </Button>
    </div>
  )
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <AlertTriangle className="h-6 w-6" />
      </div>
      <h3 className="mt-4 text-base font-semibold">工作流配置加载失败</h3>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{message}</p>
      <Button type="button" variant="outline" className="mt-6" onClick={onRetry}>
        <RefreshCw className="h-4 w-4" />
        重试
      </Button>
    </div>
  )
}

export default WorkflowsView
