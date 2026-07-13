export type AnalysisType = "contract_review" | "timeline_extraction"

export type MessagePart =
  | { type: "text"; text: string }
  | {
      type: "tool"
      toolCallId: string
      name: string
      status: "pending" | "running" | "completed" | "error"
      titleOverride?: string
    }
  | { type: "patch"; patchId: string; path: string; summary: string }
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
      status: "running" | "done" | "error"
    }
  | {
      type: "analysis_result"
      resultId: string
      analysisType: AnalysisType
      summary: string
      payload?: unknown
    }
