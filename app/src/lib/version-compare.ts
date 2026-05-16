export function compareVersions(current: string, target: string): number {
  const a = parseSemver(current)
  const b = parseSemver(target)

  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1
    }
  }

  return 0
}

export function isBelowMinVersion(current: string, minVersion: string | null): boolean {
  if (!minVersion) {
    return false
  }

  return compareVersions(current, minVersion) < 0
}

function parseSemver(value: string): [number, number, number] {
  const core = value.split(/[-+]/, 1)[0] ?? ""
  const parts = core.split(".").map((part) => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) ? parsed : 0
  })

  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]
}
