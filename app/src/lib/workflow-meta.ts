import { FileSpreadsheet, ShieldAlert, Timer, Umbrella } from "lucide-react"
import type { LucideIcon } from "lucide-react"
import type { ActiveView } from "@/stores/app-store"

export type WorkflowView = Extract<
  ActiveView,
  "contract-review" | "evidence" | "timeline" | "document-desensitization"
>

export type WorkflowMeta = {
  key: string
  title: string
  description: string
  icon: LucideIcon
  view: WorkflowView
}

export const WORKFLOW_META: Record<string, WorkflowMeta> = {
  contract_review: {
    key: "contract_review",
    title: "合同审查",
    description: "AI 通读合同条款,标注风险点与谈判建议。",
    icon: ShieldAlert,
    view: "contract-review",
  },
  evidence_book: {
    key: "evidence_book",
    title: "证据册",
    description: "整理案件证据,生成结构化证据清单与目录。",
    icon: FileSpreadsheet,
    view: "evidence",
  },
  timeline: {
    key: "timeline",
    title: "时间线",
    description: "从材料中抽取关键事件,按时间轴汇总案件脉络。",
    icon: Timer,
    view: "timeline",
  },
  document_desensitization: {
    key: "document_desensitization",
    title: "文档脱敏",
    description: "自动识别并脱敏文档中的敏感信息,导出可分享版本。",
    icon: Umbrella,
    view: "document-desensitization",
  },
}

export function getWorkflowMeta(key: string): WorkflowMeta | undefined {
  return WORKFLOW_META[key]
}
