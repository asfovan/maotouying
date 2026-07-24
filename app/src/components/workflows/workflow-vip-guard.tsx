import type { ReactNode } from "react"
import { WorkflowAccessNotice } from "@/components/workflows/workflow-access-notice"
import { useWorkflowActionDecision } from "@/lib/workflow-authorization"

interface WorkflowVipGuardProps {
  workflowKey: string
  children: ReactNode
}

export function WorkflowVipGuard({ workflowKey, children }: WorkflowVipGuardProps) {
  const decision = useWorkflowActionDecision(workflowKey, "execute")
  return (
    <div className="flex h-full min-h-0 flex-col">
      <WorkflowAccessNotice decision={decision} />
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  )
}
