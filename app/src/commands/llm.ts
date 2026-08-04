import { invoke } from "@tauri-apps/api/core"

export interface LlmStreamRequest {
  requestId: string
  url: string
  headers: Record<string, string>
  body: unknown
  timeoutMs?: number | null
  idleTimeoutMs?: number | null
}

export async function startLlmStream(request: LlmStreamRequest): Promise<void> {
  await invoke("start_llm_stream", { request })
}

export async function cancelLlmStream(requestId: string): Promise<void> {
  await invoke("cancel_llm_stream", { requestId })
}
