const NO_ACCOUNTS_PATTERN = /HTTP\s*503[\s\S]*no\s*available\s*accounts/i

export function friendlyChatErrorMessage(raw: string): string {
  if (NO_ACCOUNTS_PATTERN.test(raw)) {
    return "当前模型已达负载上限，请稍后重试或联系客服。"
  }
  return raw
}
