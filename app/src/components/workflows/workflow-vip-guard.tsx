import type { ReactNode } from "react"
import { CircleOff, Crown, Loader2, RefreshCw, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { decideWorkflowAccess } from "@/lib/workflow-entitlement"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

interface WorkflowVipGuardProps {
  workflowKey: string
  children: ReactNode
}

export function WorkflowVipGuard({ workflowKey, children }: WorkflowVipGuardProps) {
  const lease = useWorkflowEntitlementStore((state) => state.lease)
  const decision = decideWorkflowAccess(lease, workflowKey)

  if (decision.allowed) {
    return <>{children}</>
  }
  if (decision.reason === "vip-required") {
    return <VipRequiredEmpty />
  }
  if (decision.reason === "verification-required") {
    return <VerificationRequiredEmpty />
  }
  if (decision.reason === "disabled") {
    return <WorkflowDisabledEmpty />
  }
  return <PendingVerificationEmpty />
}

function VipRequiredEmpty() {
  const setActiveView = useAppStore((state) => state.setActiveView)
  const setAccountTab = useAppStore((state) => state.setAccountTab)

  return (
    <GuardSurface
      icon={<Crown className="size-6" />}
      iconClassName="bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"
      title="需要 VIP"
      description="该工作流由 VIP 套餐提供，开通后即可使用。"
      action={(
        <Button type="button" onClick={() => {
          setActiveView("account")
          setAccountTab("membership")
        }}>
          <Crown className="size-4" />
          去开通会员
        </Button>
      )}
    />
  )
}

function VerificationRequiredEmpty() {
  return (
    <GuardSurface
      icon={<WifiOff className="size-6" />}
      iconClassName="bg-orange-100 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300"
      title="会员状态需要联网验证"
      description="本机授权租约已过期。联网更新后才能启动新的 VIP 任务，已经运行的任务不会中断。"
      action={(
        <Button type="button" onClick={() => void useAuthStore.getState().refreshUser()}>
          <RefreshCw className="size-4" />
          立即验证
        </Button>
      )}
    />
  )
}

function WorkflowDisabledEmpty() {
  return (
    <GuardSurface
      icon={<CircleOff className="size-6" />}
      iconClassName="bg-muted text-muted-foreground"
      title="工作流已停用"
      description="该工作流当前未启用，请稍后再试或联系管理员。"
    />
  )
}

function PendingVerificationEmpty() {
  return (
    <GuardSurface
      icon={<Loader2 className="size-6 animate-spin" />}
      iconClassName="bg-muted text-muted-foreground"
      title="正在验证工作流授权"
      description="正在读取本机签名租约；若长时间未完成，请联网后重试。"
    />
  )
}

function GuardSurface({
  icon,
  iconClassName,
  title,
  description,
  action,
}: {
  icon: ReactNode
  iconClassName: string
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="flex max-w-md flex-col items-center text-center">
        <div className={`flex size-12 items-center justify-center rounded-2xl ${iconClassName}`}>
          {icon}
        </div>
        <h3 className="mt-4 text-base font-semibold">{title}</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    </div>
  )
}
