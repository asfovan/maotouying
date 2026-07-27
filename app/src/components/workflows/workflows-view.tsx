import { useState } from "react"
import { CircleAlert, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import {
  getWorkflowActionDecision,
  useWorkflowActionDecision,
  type WorkflowActionDecision,
} from "@/lib/workflow-authorization"
import { enterWorkflow } from "@/lib/workflow-entry"
import { WORKFLOW_META } from "@/lib/workflow-meta"
import { showToast } from "@/stores/toast-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"
import { WorkflowCard, type WorkflowCardState } from "./workflow-card"
import type { WorkflowConfig } from "@/lib/api/workflows"
import type { WorkflowMeta } from "@/lib/workflow-meta"

type WorkflowScope = "all" | "vip" | "free"

function cardState(
  config: WorkflowConfig,
  decision: WorkflowActionDecision,
): WorkflowCardState {
  if (!decision.allowed) {
    if (decision.reason === "login-required") return "pending"
    if (decision.reason === "disabled") return "disabled"
    if (decision.reason === "verification-required") return "expired"
    if (decision.reason === "pending-verification") return "pending"
  }
  if (config.is_free || !config.vip_only) return "free"
  return config.vip_only ? "vip" : "available"
}

function WorkflowCatalogCard({
  config,
  meta,
  onEnter,
}: {
  config: WorkflowConfig
  meta: WorkflowMeta
  onEnter: () => void
}) {
  const decision = useWorkflowActionDecision(config.key, "execute")
  return (
    <WorkflowCard
      meta={meta}
      config={config}
      state={cardState(config, decision)}
      onEnter={onEnter}
    />
  )
}

export function WorkflowsView() {
  const { data: configs, error, source, isRefreshing, refresh } = useWorkflowConfigs()
  const refreshError = useWorkflowEntitlementStore((state) => state.refreshError)
  const [scope, setScope] = useState<WorkflowScope>("all")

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
    enterWorkflow(meta.view)
    const decision = getWorkflowActionDecision(config.key, "execute")
    if (!decision.allowed) {
      showToast(decision.message, decision.reason === "disabled" ? "warning" : "info")
    }
  }

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 min-w-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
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
          <div className="my-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
            <CircleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1 leading-5">
              {error
                ? `目录更新失败，继续显示${source === "builtin" ? "内置目录" : "本地缓存"}：${error}`
                : refreshError}
            </p>
            {error ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 shrink-0 rounded-full border-amber-300 bg-transparent px-3 text-[11px] text-amber-950 shadow-none hover:bg-amber-100 hover:text-amber-950 dark:border-amber-800 dark:text-amber-100 dark:hover:bg-amber-950/50 dark:hover:text-amber-100"
                onClick={() => void refresh()}
                disabled={isRefreshing}
              >
                {isRefreshing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                {isRefreshing ? "重试中" : "重试"}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="h-4" />
        )}

        <div className="grid min-w-0 grid-cols-1 items-stretch gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {visibleWorkflowItems.map(({ config, meta }) => {
            return (
              <WorkflowCatalogCard
                key={config.key}
                meta={meta}
                config={config}
                onEnter={() => handleCardEnter(meta, config)}
              />
            )
          })}
        </div>
      </div>

    </ScrollArea>
  )
}

export default WorkflowsView
