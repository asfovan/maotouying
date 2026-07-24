import { getWorkflowActionDecision } from "@/lib/workflow-authorization"

type WorkflowAccessDecision =
  | { allowed: true }
  | {
      allowed: false
      code: "VIP_REQUIRED" | "WORKFLOW_ENTITLEMENT_REQUIRED" | "WORKFLOW_DISABLED"
      message: string
    }

export async function checkWorkflowAccess(
  workflowKey: string,
  workflowTitle: string,
): Promise<WorkflowAccessDecision> {
  const decision = getWorkflowActionDecision(workflowKey, "execute")
  if (decision.allowed) {
    return { allowed: true }
  }

  const code = decision.reason === "disabled"
    ? "WORKFLOW_DISABLED"
    : decision.reason === "vip-required"
      ? "VIP_REQUIRED"
      : "WORKFLOW_ENTITLEMENT_REQUIRED"
  return {
    allowed: false,
    code,
    message: decision.reason === "vip-required"
      ? `「${workflowTitle}」当前需要 VIP 权限，当前账号尚未开通。`
      : decision.message,
  }
}

export async function buildVipWorkflowBlockResult(params: {
  workflowKey: string
  workflowTitle: string
  fallbackInstruction: string
}): Promise<string | null> {
  const decision = await checkWorkflowAccess(params.workflowKey, params.workflowTitle)
  if (decision.allowed) {
    return null
  }

  return JSON.stringify(
    {
      ok: false,
      error: {
        code: decision.code,
        message: decision.message,
        retryable: decision.code === "WORKFLOW_ENTITLEMENT_REQUIRED",
        hint: params.fallbackInstruction,
      },
      fallback: {
        recommendedTool: "read_file",
        instruction: params.fallbackInstruction,
      },
    },
    null,
    2,
  )
}
