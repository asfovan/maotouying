/**
 * Normalize a path to use forward slashes (works on both macOS and Windows).
 * Windows APIs accept forward slashes, so normalizing to / is safe everywhere.
 */
export function normalizePath(p: string): string {
  return stripWindowsVerbatimPathPrefix(p).replace(/\\/g, "/")
}

export function stripWindowsVerbatimPathPrefix(p: string): string {
  return sanitizeWindowsVerbatimPaths(p)
}

export function sanitizeWindowsVerbatimPaths(value: string): string {
  return value
    .replace(/\\\\\?\\UNC\\/gi, "\\\\")
    .replace(/\\\\\?\\/g, "")
    .replace(/\/\/\?\/UNC\//gi, "//")
    .replace(/\/\/\?\//g, "")
}

export function formatPathForClipboard(p: string): string {
  const stripped = stripWindowsVerbatimPathPrefix(p)
  if (/^[A-Za-z]:[\\/]/.test(stripped)) {
    return stripped.replace(/\//g, "\\")
  }
  if (stripped.startsWith("//")) {
    return `\\\\${stripped.slice(2).replace(/\//g, "\\")}`
  }
  return stripped
}

export function resolvePath(p: string): string {
  const normalized = normalizePath(p)
  const uncMatch = normalized.match(/^\/\/([^/]+)\/([^/]+)(?:\/(.*))?$/)
  if (uncMatch) {
    const [, server = "", share = "", rest = ""] = uncMatch
    const resolved: string[] = []
    for (const segment of rest.split("/")) {
      if (!segment || segment === ".") continue
      if (segment === "..") {
        resolved.pop()
      } else {
        resolved.push(segment)
      }
    }
    const suffix = resolved.length ? `/${resolved.join("/")}` : ""
    return `//${server}/${share}${suffix}`
  }
  const match = normalized.match(/^([A-Za-z]:)?(\/?)(.*)$/)

  if (!match) {
    return normalized
  }

  const [, drive = "", leadingSlash = "", rest = ""] = match
  const absolute = leadingSlash === "/"
  const resolved: string[] = []

  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") {
      continue
    }

    if (segment === "..") {
      if (resolved.length > 0) {
        resolved.pop()
      }
      continue
    }

    resolved.push(segment)
  }

  const joined = resolved.join("/")

  if (drive) {
    if (!joined && absolute) {
      return `${drive}/`
    }
    return `${drive}${absolute ? "/" : ""}${joined}` || drive
  }

  if (absolute) {
    return joined ? `/${joined}` : "/"
  }

  return joined
}

/**
 * Join path segments with forward slashes.
 */
export function joinPath(...segments: string[]): string {
  const combined = segments
    .map(normalizePath)
    .join("/")
  const isUnc = combined.startsWith("//")
  const collapsed = combined.replace(/\/+/g, "/")
  return isUnc ? `/${collapsed}` : collapsed
}

/**
 * Get the filename from a path (handles both / and \).
 */
export function getFileName(p: string): string {
  const normalized = normalizePath(p)
  return normalized.split("/").pop() ?? p
}

export function basename(p: string): string {
  const normalized = normalizePath(p).replace(/\/+$/, "")
  return getFileName(normalized)
}

export function dirname(p: string): string {
  const normalized = normalizePath(p).replace(/\/+$/, "")
  const segments = normalized.split("/")

  if (segments.length <= 1) {
    return normalized
  }

  return segments.slice(0, -1).join("/") || "/"
}

/**
 * Get the file stem (filename without extension).
 */
export function getFileStem(p: string): string {
  const name = getFileName(p)
  const lastDot = name.lastIndexOf(".")
  return lastDot > 0 ? name.slice(0, lastDot) : name
}

/** Get a lowercase extension without the leading dot. Dotfiles have no extension. */
export function getFileExtension(p: string): string {
  const name = getFileName(normalizePath(p))
  const lastDot = name.lastIndexOf(".")
  return lastDot > 0 ? name.slice(lastDot + 1).toLowerCase() : ""
}

/**
 * Get relative path from base.
 */
export function getRelativePath(fullPath: string, basePath: string): string {
  return relativePath(basePath, fullPath) ?? normalizePath(fullPath)
}

export function relativePath(rootPath: string, targetPath: string): string | null {
  const normalizedRoot = resolvePath(rootPath).replace(/\/+$/, "")
  const normalizedTarget = resolvePath(targetPath).replace(/\/+$/, "")

  if (normalizedTarget === normalizedRoot) {
    return ""
  }

  if (normalizedTarget.startsWith(`${normalizedRoot}/`)) {
    return normalizedTarget.slice(normalizedRoot.length + 1)
  }

  return null
}

/**
 * Match Rust's normalize_path_for_comparison for paths exchanged over IPC:
 * Windows drive and UNC paths are case-insensitive, while POSIX paths retain case.
 */
export function normalizePathForComparison(p: string): string {
  const normalized = resolvePath(p).replace(/\/+$/, "")
  const isWindowsPath = /^[A-Za-z]:(?:\/|$)/.test(normalized) || normalized.startsWith("//")
  return isWindowsPath ? normalized.toLowerCase() : normalized
}

export function relativePathForComparison(rootPath: string, targetPath: string): string | null {
  return relativePath(
    normalizePathForComparison(rootPath),
    normalizePathForComparison(targetPath),
  )
}
