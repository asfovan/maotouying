const NO_ACCOUNTS_PATTERN = /HTTP\s*503[\s\S]*no\s*available\s*accounts/i
const KEY_ROTATED_REMOTE_PATTERN = /API Key 已在其他设备更新/
const STREAM_INTERRUPTED_PATTERN =
  /(Failed to read streaming response|Failed to send request|timed out|connection.*(closed|reset)|network error|error sending request|request.*aborted)/i
const LLM_UNAUTHORIZED_PATTERN = /^HTTP\s+(401|403)\b/i
const LLM_UPSTREAM_PATTERN = /^HTTP\s+5\d\d\b/i
const INSUFFICIENT_BALANCE_PATTERN = /INSUFFICIENT_BALANCE/i

export function friendlyChatErrorMessage(raw: string): string {
  if (INSUFFICIENT_BALANCE_PATTERN.test(raw)) {
    return "榛果API 可用余额不足，请先充值"
  }
  if (KEY_ROTATED_REMOTE_PATTERN.test(raw)) {
    return "API Key 已在其他设备更新,已自动同步,请重新发送"
  }
  if (NO_ACCOUNTS_PATTERN.test(raw)) {
    return "当前模型已达负载上限，请稍后重试或联系客服。"
  }
  if (STREAM_INTERRUPTED_PATTERN.test(raw)) {
    return "LLM 连接中断,请重试"
  }
  if (LLM_UNAUTHORIZED_PATTERN.test(raw)) {
    return "LLM 鉴权失败,请重新登录或同步 API Key 后重试"
  }
  if (LLM_UPSTREAM_PATTERN.test(raw)) {
    return "LLM 服务暂时不可用,请稍后重试"
  }
  return raw
}

export function isRemoteKeyRotatedMessage(message: string): boolean {
  return KEY_ROTATED_REMOTE_PATTERN.test(message)
}
