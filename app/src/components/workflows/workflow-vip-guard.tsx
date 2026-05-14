import type { ReactNode } from "react"
import { Crown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/loading-state"
import { usePublicSettings } from "@/hooks/use-public-settings"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import { useAppStore } from "@/stores/app-store"
import { useIsVip } from "@/stores/auth-store"

interface WorkflowVipGuardProps {
  workflowKey: string
  children: ReactNode
}

export function WorkflowVipGuard({ workflowKey, children }: WorkflowVipGuardProps) {
  const { data: configs, isLoading: configsLoading } = useWorkflowConfigs()
  const { data: settings, isLoading: settingsLoading } = usePublicSettings()
  const isVip = useIsVip()

  if (configsLoading || settingsLoading) {
    return <LoadingState text="加载中..." />
  }

  const config = configs?.find((item) => item.key === workflowKey)
  const vipFeatureEnabled = settings?.vip_enabled !== false
  const membershipEnabled = settings?.membership_enabled !== false

  // Failure-open: missing config or VIP gating disabled, show panel as-is.
  if (!config || !vipFeatureEnabled || !config.vip_only || isVip) {
    return <>{children}</>
  }

  return <VipRequiredEmpty membershipEnabled={membershipEnabled} />
}

function VipRequiredEmpty({ membershipEnabled }: { membershipEnabled: boolean }) {
  const setActiveView = useAppStore((s) => s.setActiveView)

  function handleGoMembership() {
    // TODO(F-P3): switch to setAccountTab("membership") once membership tab is implemented.
    setActiveView("account")
  }

  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="flex max-w-md flex-col items-center text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
          <Crown className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-base font-semibold">需要 VIP</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          该工作流由 VIP 套餐提供,开通后即可使用。
        </p>
        {membershipEnabled ? (
          <Button type="button" className="mt-6" onClick={handleGoMembership}>
            <Crown className="h-4 w-4" />
            去开通会员
          </Button>
        ) : (
          <Button type="button" className="mt-6" disabled>
            暂未开放,请联系管理员
          </Button>
        )}
      </div>
    </div>
  )
}
