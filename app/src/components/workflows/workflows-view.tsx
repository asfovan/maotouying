import { useState } from "react"
import { CircleAlert } from "lucide-react"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import { decideWorkflowAccess } from "@/lib/workflow-entitlement"
import { enterWorkflow } from "@/lib/workflow-entry"
import { WORKFLOW_META } from "@/lib/workflow-meta"
import { showToast } from "@/stores/toast-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"
import { VipRequiredDialog } from "./vip-required-dialog"
import { WorkflowCard, type WorkflowCardState } from "./workflow-card"
import type { WorkflowConfig } from "@/lib/api/workflows"
import type { WorkflowMeta } from "@/lib/workflow-meta"

type WorkflowScope = "all" | "vip" | "free"

function cardState(workflowKey: string, now: number): WorkflowCardState {
  const lease = useWorkflowEntitlementStore.getState().lease
  if (!lease) return "pending"
  if (!lease.enabledWorkflows.includes(workflowKey)) return "disabled"
  const expired = lease.status === "expired" || lease.expiresAtMs <= now
  if (expired && !lease.freeWorkflows.includes(workflowKey)) return "expired"
  if (lease.freeWorkflows.includes(workflowKey)) return "free"
  if (lease.allowedWorkflows.includes(workflowKey)) {
    return lease.isVip ? "vip" : "available"
  }
  return "vip"
}

export function WorkflowsView() {
  const { data: configs, error, source } = useWorkflowConfigs()
  const lease = useWorkflowEntitlementStore((state) => state.lease)
  const refreshError = useWorkflowEntitlementStore((state) => state.refreshError)
  const [scope, setScope] = useState<WorkflowScope>("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [pendingTitle, setPendingTitle] = useState<string | undefined>(undefined)

  const workflowItems = configs.flatMap((config) => {
    const meta = WORKFLOW_META[config.key]
    return meta ? [{ config, meta }] : []
  })
  const visibleWorkflowItems = workflowItems.filter(({ config }) => {
    if (scope === "all") return true
    const isFree = config.is_free || !config.vip_only
    return scope === "free" ? isFree : !isFree
  })

  function handleCardEnter(meta: WorkflowMeta, config: WorkflowConfig) {
    if (config.key === "timeline") {
      enterWorkflow(meta.view)
      return
    }
    const decision = decideWorkflowAccess(lease, config.key)
    if (decision.allowed) {
      enterWorkflow(meta.view)
      return
    }
    if (decision.reason === "vip-required") {
      setPendingTitle(meta.title)
      setDialogOpen(true)
      return
    }
    showToast(decision.message, decision.reason === "disabled" ? "warning" : "info")
  }

  return (
    <div className="skills-reference-surface h-full min-h-0 min-w-0 overflow-y-auto bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
      <div className="mx-auto flex w-full max-w-[2040px] flex-col px-4 pb-6 pt-2.5 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center border-b border-[var(--skill-border)] pb-1.5">
          <Tabs
            value={scope}
            className="gap-0"
            onValueChange={(value) => {
              if (value === "all" || value === "vip" || value === "free") {
                setScope(value)
              }
            }}
          >
            <TabsList
              className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5"
              aria-label="按工作流类型筛选"
            >
              <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              <TabsTrigger value="all" className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none">
                全部
              </TabsTrigger>
              <TabsTrigger value="vip" className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none">
                VIP
              </TabsTrigger>
              <TabsTrigger value="free" className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none">
                免费
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {error || refreshError ? (
          <div className="my-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="leading-5">
              {error ? `目录更新失败，继续显示${source === "builtin" ? "内置目录" : "本地缓存"}：${error}` : refreshError}
            </p>
          </div>
        ) : (
          <div className="h-4" />
        )}

        <div className="grid min-w-0 grid-cols-1 items-stretch gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {visibleWorkflowItems.map(({ config, meta }) => {
            return (
              <WorkflowCard
                key={config.key}
                meta={meta}
                config={config}
                state={cardState(config.key, Date.now())}
                onEnter={() => handleCardEnter(meta, config)}
              />
            )
          })}
        </div>
      </div>

      <VipRequiredDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        workflowTitle={pendingTitle}
        membershipEnabled
      />
    </div>
  )
}

export default WorkflowsView
