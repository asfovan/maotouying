import {
  Bell,
  BookOpenCheck,
  Bot,
  FileCheck2,
  LayoutDashboard,
  Scale,
  ScanSearch,
  ScanText,
  ShieldOff,
  Sparkles,
  Timer,
  Workflow,
  type LucideIcon,
} from "lucide-react"
import type { WorkspaceView } from "@/types/workspace"

export const WORKSPACE_VIEW_ICONS: Record<WorkspaceView, LucideIcon> = {
  overview: LayoutDashboard,
  search: ScanSearch,
  "legal-search": Scale,
  assistant: Bot,
  commands: Sparkles,
  workflows: Workflow,
  "ocr-cache": ScanText,
  notifications: Bell,
  evidence: BookOpenCheck,
  timeline: Timer,
  "contract-review": FileCheck2,
  "document-desensitization": ShieldOff,
}
