import * as authApi from "@/lib/api/auth"
import * as workflowsApi from "@/lib/api/workflows"
import { useAuthStore } from "@/stores/auth-store"

const DEFAULT_VIP_WORKFLOW_KEYS = new Set([
  "contract_review",
  "evidence_book",
  "timeline",
])

type WorkflowAccessDecision =
  | { allowed: true }
  | {
      allowed: false
      code: "VIP_REQUIRED"
      message: string
    }

export async function checkWorkflowAccess(
  workflowKey: string,
  workflowTitle: string,
): Promise<WorkflowAccessDecision> {
  if (useAuthStore.getState().user?.subscription?.is_vip === true) {
    return { allowed: true }
  }

  const settings = await authApi.getPublicSettings().catch(() => null)
  if (settings?.vip_enabled === false) {
    return { allowed: true }
  }

  const configs = await workflowsApi.getWorkflowConfigs().catch(() => null)
  const config = configs?.find((item) => item.key === workflowKey)
  const vipOnly = config
    ? config.vip_only && !config.is_free
    : DEFAULT_VIP_WORKFLOW_KEYS.has(workflowKey)

  if (!vipOnly) {
    return { allowed: true }
  }

  return {
    allowed: false,
    code: "VIP_REQUIRED",
    message: `「${workflowTitle}」是 VIP 工作流,当前账号暂不能运行该工作流。`,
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
        retryable: false,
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
