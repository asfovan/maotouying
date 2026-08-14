import {
  callPkulawMcpTool,
  cancelPkulawMcpCall,
  type PkulawMcpCallResult,
  type PkulawMcpToolName,
} from "@/commands/pkulaw-mcp"
import { getPkulawAccessToken } from "@/lib/pkulaw-mcp-credential"
import type { PkulawToolArguments } from "@/lib/pkulaw-mcp-types"
import { useAuthStore } from "@/stores/auth-store"
import { createRequestId } from "@/lib/request-id"
import { CANCELLED_MESSAGE } from "@/lib/app-error"

export type PkulawMcpErrorCode =
  | "MISSING_PKULAW_ACCESS_TOKEN"
  | "INVALID_PKULAW_ACCESS_TOKEN"
  | "INVALID_PKULAW_PROBE_REQUEST"
  | "INVALID_PKULAW_TOOL_ARGUMENTS"
  | "PKULAW_TOOL_ARGUMENTS_TOO_LARGE"
  | "UNKNOWN_PKULAW_SERVICE"
  | "UNKNOWN_PKULAW_TOOL"
  | "PKULAW_UNAUTHORIZED"
  | "PKULAW_FORBIDDEN"
  | "PKULAW_NOT_FOUND"
  | "PKULAW_RATE_LIMITED"
  | "PKULAW_TIMEOUT"
  | "PKULAW_CANCELLED"
  | "PKULAW_CALL_STATE_POISONED"
  | "PKULAW_NETWORK_ERROR"
  | "PKULAW_PROTOCOL_ERROR"
  | "PKULAW_PROBE_STATE_POISONED"
  | "PKULAW_SERVER_ERROR"
  | "PKULAW_RESPONSE_TOO_LARGE"
  | "PKULAW_UNAVAILABLE"
  // MCP 协议返回 isError=true 时由前端包装，Rust 不会把它作为命令错误码发出。
  | "PKULAW_TOOL_ERROR"
  // 前端登录代际保护产生的本地码，Rust 不会发出。
  | "PKULAW_ACCOUNT_CHANGED"

export class PkulawMcpError extends Error {
  constructor(
    public readonly code: PkulawMcpErrorCode,
    message: string,
  ) {
    super(message)
    this.name = "PkulawMcpError"
  }
}

function parseCommandError(error: unknown): PkulawMcpError {
  const message = error instanceof Error ? error.message : String(error)
  const match = /^([A-Z][A-Z0-9_]+):\s*(.+)$/.exec(message)
  const code = match?.[1] as PkulawMcpErrorCode | undefined
  if (code) {
    return new PkulawMcpError(code, match?.[2] ?? message)
  }
  return new PkulawMcpError("PKULAW_UNAVAILABLE", message || "北大法宝服务暂不可用")
}

function toolErrorMessage(result: PkulawMcpCallResult): string {
  if (typeof result.text === "string" && result.text.trim()) {
    return result.text.trim()
  }
  if (result.data && typeof result.data === "object") {
    const record = result.data as Record<string, unknown>
    for (const key of ["message", "Message", "msg", "Msg", "error", "detail"]) {
      if (typeof record[key] === "string" && record[key].trim()) {
        return record[key].trim()
      }
    }
  }
  return "北大法宝工具未能完成请求"
}

export async function invokePkulawTool<T extends PkulawMcpToolName>(
  toolName: T,
  argumentsValue: PkulawToolArguments<T>,
  options: { signal?: AbortSignal; requestId?: string } = {},
): Promise<PkulawMcpCallResult> {
  const auth = useAuthStore.getState()
  const userId = auth.user?.id ?? null
  const authGeneration = auth.generation
  if (userId === null) {
    throw new PkulawMcpError("PKULAW_ACCOUNT_CHANGED", "请先登录猫头鹰账号")
  }

  const accessToken = await getPkulawAccessToken(userId)
  if (!accessToken) {
    throw new PkulawMcpError(
      "MISSING_PKULAW_ACCESS_TOKEN",
      "请先在设置 → 北大法宝中保存 Access Token",
    )
  }
  if (
    useAuthStore.getState().generation !== authGeneration
    || useAuthStore.getState().user?.id !== userId
  ) {
    throw new PkulawMcpError("PKULAW_ACCOUNT_CHANGED", "登录状态已变化，请重试")
  }

  const requestId = options.requestId ?? createRequestId("pkulaw-call")
  if (options.signal?.aborted) {
    throw new PkulawMcpError("PKULAW_CANCELLED", CANCELLED_MESSAGE)
  }
  const abortHandler = () => {
    void cancelPkulawMcpCall(requestId).catch(() => undefined)
  }
  options.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    const result = await callPkulawMcpTool({
      requestId,
      accessToken,
      toolName,
      arguments: argumentsValue as unknown as Record<string, unknown>,
    })
    if (
      useAuthStore.getState().generation !== authGeneration
      || useAuthStore.getState().user?.id !== userId
    ) {
      throw new PkulawMcpError("PKULAW_ACCOUNT_CHANGED", "登录状态已变化，请重试")
    }
    if (result.isError) {
      throw new PkulawMcpError("PKULAW_TOOL_ERROR", toolErrorMessage(result))
    }
    return result
  } catch (error) {
    if (error instanceof PkulawMcpError) {
      throw error
    }
    throw parseCommandError(error)
  } finally {
    options.signal?.removeEventListener("abort", abortHandler)
  }
}
