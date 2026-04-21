export type SaveTarget = "drafts" | "notes"

export const SAVE_TARGETS: SaveTarget[] = ["drafts", "notes"]

export const SAVE_TARGET_LABELS: Record<SaveTarget, string> = {
  drafts: "草稿",
  notes: "笔记",
}

export function getSaveTargetLabel(target: SaveTarget): string {
  return SAVE_TARGET_LABELS[target]
}

export function getSaveTargetActionLabel(target: SaveTarget): string {
  return `保存到${getSaveTargetLabel(target)}`
}
