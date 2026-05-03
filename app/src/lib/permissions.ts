export type PermissionTag =
  | "read_case"
  | "write_new_draft"
  | "overwrite_draft"
  | "overwrite_material"
  | "overwrite_evidence"

export const ALWAYS_ALLOWABLE_PERMISSION_TAGS = new Set<PermissionTag>([
  "write_new_draft",
  "overwrite_draft",
])

export const HIGH_RISK_PERMISSION_TAGS = new Set<PermissionTag>([
  "overwrite_material",
  "overwrite_evidence",
])

export function isHighRiskPermission(tag: PermissionTag): boolean {
  return HIGH_RISK_PERMISSION_TAGS.has(tag)
}

export function canPersistPermissionAlways(tag: PermissionTag): boolean {
  return ALWAYS_ALLOWABLE_PERMISSION_TAGS.has(tag)
}
