import type {
  FolderSkillContinuation,
  FolderSkillCoverageReport,
  FolderSkillExecutionPlan,
} from "@/lib/folder-skill-types"
import type { PkulawNormalizedResult } from "@/lib/pkulaw-mcp-types"
import type { PkulawMcpToolName } from "@/commands/pkulaw-mcp"
import type { ToolOutcome } from "@/lib/ai-tool-outcome"
import type { DocumentCoverageSummary } from "@/lib/document-coverage"

export type AnalysisType = "contract_review" | "timeline_extraction"

export type MessagePart =
  | { type: "text"; text: string }
  | {
      type: "tool"
      toolCallId: string
      name: string
      status: "pending" | "running" | "completed" | "error"
      argumentsSummary?: string
      resultBytes?: number
      durationMs?: number
      outcome?: ToolOutcome
    }
  | { type: "patch"; patchId: string; path: string; summary: string }
  | {
      type: "memory_update"
      scope: "global" | "case"
      path: string
      summary: string
      revision: string
      updatedAt: string
    }
  | {
      type: "file"
      path: string
      bytesWritten: number
      mode: "create_draft" | "overwrite_draft"
      summary: string
    }
  | {
      type: "task_progress"
      taskId: string
      label: string
      progressRatio: number
      status: "running" | "done" | "partial" | "cancelled" | "error"
    }
  | {
      type: "analysis_result"
      resultId: string
      analysisType: AnalysisType
      summary: string
      payload?: unknown
    }
  | {
      type: "folder_skill_coverage"
      coverage: FolderSkillCoverageReport
      plan: FolderSkillExecutionPlan
      continuation?: FolderSkillContinuation
    }
  | {
      type: "document_coverage"
      coverage: DocumentCoverageSummary[]
    }
  | {
      type: "pkulaw_result"
      command: "/fabao" | "/anhao" | "/fatiao" | "/anli" | "/fagui"
      toolName: PkulawMcpToolName
      title: string
      querySummary: string
      result: PkulawNormalizedResult
    }
