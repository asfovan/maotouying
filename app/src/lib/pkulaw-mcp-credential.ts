import {
  deleteCredential,
  getCredential,
  setCredential,
} from "@/lib/secure-credential-store"

const PKULAW_MCP_CREDENTIAL_SUFFIX = "mcp.pkulaw.access_token"

function assertUserId(userId: number): void {
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new TypeError("Invalid user id for PKULAW MCP credential")
  }
}

export function pkulawMcpCredentialKey(userId: number): string {
  assertUserId(userId)
  return `user.${userId}.${PKULAW_MCP_CREDENTIAL_SUFFIX}`
}

export function normalizePkulawAccessToken(value: string): string {
  const trimmed = stripWrappingQuotes(value.trim())
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new TypeError("Access Token 格式不合法")
  }
  if (!trimmed) {
    return ""
  }

  const bearerMatch = /^bearer(?:\s+(.+))?$/i.exec(trimmed)
  const token = (bearerMatch ? bearerMatch[1] ?? "" : trimmed).trim()
  if (!token || /\s/.test(token) || !/^[\x21-\x7e]+$/.test(token)) {
    throw new TypeError("Access Token 格式不合法")
  }

  const normalized = `Bearer ${token}`
  if (normalized.length > 8192) {
    throw new TypeError("Access Token 格式不合法")
  }
  return normalized
}

function stripWrappingQuotes(value: string): string {
  const pairs = [["'", "'"], ['"', '"'], ["‘", "’"], ["“", "”"]] as const
  for (const [open, close] of pairs) {
    if (value.startsWith(open) && value.endsWith(close)) {
      return value.slice(open.length, -close.length).trim()
    }
  }
  return value
}

export async function getPkulawAccessToken(userId: number): Promise<string | null> {
  const key = pkulawMcpCredentialKey(userId)
  const stored = await getCredential(key)
  if (stored === null) {
    return null
  }

  const normalized = normalizePkulawAccessToken(stored)
  if (!normalized) {
    await deleteCredential(key)
    return null
  }
  if (normalized !== stored) {
    await setCredential(key, normalized)
  }
  return normalized
}

export async function savePkulawAccessToken(
  userId: number,
  value: string,
): Promise<string | null> {
  const key = pkulawMcpCredentialKey(userId)
  const normalized = normalizePkulawAccessToken(value)
  if (!normalized) {
    await deleteCredential(key)
    return null
  }
  await setCredential(key, normalized)
  return normalized
}
