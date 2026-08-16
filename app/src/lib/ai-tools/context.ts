export interface ToolProgressUpdate {
  message: string
  progressRatio?: number
  status?: "running" | "done" | "partial" | "cancelled" | "error"
  taskId?: string
  userNotice?: {
    key: string
    message: string
  }
}

export interface AiToolReference {
  path: string
  kind: "file" | "directory"
  title?: string
}

export interface AiToolContext {
  casePath: string
  mentionedFiles?: readonly AiToolReference[]
  signal?: AbortSignal
  onProgress?: (progress: string | ToolProgressUpdate) => void
  conversationId?: string
  messageId?: string
  userId?: number | null
  authGeneration?: number
  folderSkillPlan?: import("@/lib/folder-skill-types").FolderSkillExecutionPlan
  setOutcome?: (outcome: import("@/lib/ai-tool-outcome").ToolOutcome) => void
}

export interface ToolExecutionOptions {
  mentionedFiles?: readonly AiToolReference[]
  signal?: AbortSignal
  onProgress?: (progress: string | ToolProgressUpdate) => void
  conversationId?: string
  messageId?: string
  userId?: number | null
  authGeneration?: number
  folderSkillPlan?: import("@/lib/folder-skill-types").FolderSkillExecutionPlan
  setOutcome?: (outcome: import("@/lib/ai-tool-outcome").ToolOutcome) => void
}
