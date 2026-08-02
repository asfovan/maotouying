import { invoke } from "@tauri-apps/api/core"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"

export type PkulawMcpService = {
  id: string
  displayName: string
  description: string
  endpoint: string
  docUrl: string
}

export type PkulawMcpServiceProbeStatus =
  | "success"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "network_error"
  | "protocol_error"
  | "server_error"
  | "unavailable"

export type PkulawMcpServiceProbeResult = {
  serviceId: string
  status: PkulawMcpServiceProbeStatus
  endpoint: string
  toolCount: number
  toolNames: string[]
  message: string
}

export type PkulawMcpProbeStatus =
  | "connected"
  | "partial"
  | "unauthorized"
  | "no_access"
  | "network_error"
  | "timeout"
  | "rate_limited"
  | "protocol_error"
  | "server_error"
  | "unavailable"

export type PkulawMcpProbeReport = {
  requestId: string
  status: PkulawMcpProbeStatus
  durationMs: number
  services: PkulawMcpServiceProbeResult[]
}

export type PkulawMcpProbeRequest = {
  requestId: string
  accessToken: string
}

export type PkulawMcpToolName =
  | "get_law_list"
  | "search_article"
  | "get_article"
  | "get_case_list"
  | "search_case"
  | "anhao_recognition"
  | "law_recognition"
  | "get_law_item_content"
  | "get_linked_content"
  | "adjust_provisions"

export type PkulawMcpCallRequest = {
  requestId: string
  accessToken: string
  toolName: PkulawMcpToolName
  arguments: Record<string, unknown>
}

export type PkulawMcpCallResult = {
  requestId: string
  serviceId: string
  toolName: PkulawMcpToolName
  durationMs: number
  data: unknown | null
  text: string | null
  isError: boolean
}

const activeProbeIds = new Set<string>()
const activeCallIds = new Set<string>()

export function listPkulawMcpServices(): Promise<PkulawMcpService[]> {
  return invoke("list_pkulaw_mcp_services")
}

export async function probePkulawMcp(
  request: PkulawMcpProbeRequest,
): Promise<PkulawMcpProbeReport> {
  activeProbeIds.add(request.requestId)
  try {
    return await invoke<PkulawMcpProbeReport>("probe_pkulaw_mcp", { request })
  } finally {
    activeProbeIds.delete(request.requestId)
  }
}

export async function cancelPkulawMcpProbe(requestId: string): Promise<void> {
  activeProbeIds.delete(requestId)
  await invoke<void>("cancel_pkulaw_mcp_probe", { requestId })
}

export function cancelAllPkulawMcpProbes(): void {
  const requestIds = [...activeProbeIds]
  activeProbeIds.clear()
  for (const requestId of requestIds) {
    void invoke<void>("cancel_pkulaw_mcp_probe", { requestId }).catch(() => undefined)
  }
}

export async function callPkulawMcpTool(
  request: PkulawMcpCallRequest,
): Promise<PkulawMcpCallResult> {
  activeCallIds.add(request.requestId)
  try {
    return await invoke<PkulawMcpCallResult>("call_pkulaw_mcp_tool", { request })
  } finally {
    activeCallIds.delete(request.requestId)
  }
}

export async function cancelPkulawMcpCall(requestId: string): Promise<void> {
  activeCallIds.delete(requestId)
  await invoke<void>("cancel_pkulaw_mcp_call", { requestId })
}

export function cancelAllPkulawMcpCalls(): void {
  const requestIds = [...activeCallIds]
  activeCallIds.clear()
  for (const requestId of requestIds) {
    void invoke<void>("cancel_pkulaw_mcp_call", { requestId }).catch(() => undefined)
  }
}

registerAuthenticationRuntimeStopHandler(() => {
  cancelAllPkulawMcpProbes()
  cancelAllPkulawMcpCalls()
})
