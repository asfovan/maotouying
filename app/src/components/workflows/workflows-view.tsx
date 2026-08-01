import { CircleAlert, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import {
  useWorkflowActionDecision,
  type WorkflowActionDecision,
} from "@/lib/workflow-authorization"
import { enterConfiguredWorkflow } from "@/lib/workflow-entry"
import { WORKFLOW_META } from "@/lib/workflow-meta"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"
import { WorkflowCard, type WorkflowCardState } from "./workflow-card"
import type { WorkflowConfig } from "@/lib/api/workflows"
import type { WorkflowMeta } from "@/lib/workflow-meta"

function cardState(
  decision: WorkflowActionDecision,
): WorkflowCardState {
  if (!decision.allowed) {
    if (decision.reason === "login-required") return "pending"
    if (decision.reason === "disabled") return "disabled"
    if (decision.reason === "verification-required") return "expired"
    if (decision.reason === "pending-verification") return "pending"
  }
  return "available"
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
      state={cardState(decision)}
      onEnter={onEnter}
    />
  )
}

export function WorkflowsView() {
  const { data: configs, error, source, isRefreshing, refresh } = useWorkflowConfigs()
  const refreshError = useWorkflowEntitlementStore((state) => state.refreshError)
  const workflowItems = configs.flatMap((config) => {
    const meta = WORKFLOW_META[config.key]
    return meta ? [{ config, meta }] : []
  })
  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 min-w-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[2040px] flex-col px-4 pb-6 pt-2.5 sm:px-6 lg:px-8">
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
          {workflowItems.map(({ config, meta }) => {
            return (
              <WorkflowCatalogCard
                key={config.key}
                meta={meta}
                config={config}
                onEnter={() => enterConfiguredWorkflow(meta, config)}
              />
            )
          })}
        </div>
      </div>

    </ScrollArea>
  )
}

export default WorkflowsView
