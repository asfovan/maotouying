import { apiGet } from "@/lib/api-client"

export type WorkflowConfig = {
  key: string
  vip_only: boolean
  is_free: boolean
  triggerable_in_chat: boolean
  official: boolean
  sort_order: number
  enabled?: boolean
}

export type WorkflowConfigsEnvelope = {
  configs: WorkflowConfig[]
}

export type WorkflowConfigsPayload = WorkflowConfig[] | WorkflowConfigsEnvelope

export function normalizeWorkflowConfigsPayload(payload: WorkflowConfigsPayload): WorkflowConfig[] {
  if (Array.isArray(payload)) {
    return payload
  }

  return payload.configs ?? []
}

export async function getWorkflowConfigs(): Promise<WorkflowConfig[]> {
  const payload = await apiGet<WorkflowConfigsPayload>(
    "/workflows/config",
    undefined,
    { skipAuth: true },
  )
  return normalizeWorkflowConfigsPayload(payload)
}

export const workflowsApi = {
  getWorkflowConfigs,
}
