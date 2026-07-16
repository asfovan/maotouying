export interface ToolProgressUpdate {
  message: string
  progressRatio?: number
  status?: "running" | "done" | "error"
  taskId?: string
  userNotice?: {
    key: string
    message: string
  }
}

export interface AiToolContext {
  casePath: string
  signal?: AbortSignal
  onProgress?: (progress: string | ToolProgressUpdate) => void
  conversationId?: string
  messageId?: string
}

export interface ToolExecutionOptions {
  signal?: AbortSignal
  onProgress?: (progress: string | ToolProgressUpdate) => void
  conversationId?: string
  messageId?: string
}
