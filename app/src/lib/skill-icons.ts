import type { LucideIcon } from "lucide-react"
import {
  Calendar,
  FileSearch,
  FileText,
  FolderSearch,
  ListChecks,
  Scale,
  Sparkles,
} from "lucide-react"

export const SKILL_ICON_MAP: Record<string, LucideIcon> = {
  Calendar,
  FileSearch,
  FileText,
  FolderSearch,
  ListChecks,
  Scale,
  Sparkles,
}

export function resolveSkillIcon(iconName: string): LucideIcon {
  return SKILL_ICON_MAP[iconName] ?? Sparkles
}
