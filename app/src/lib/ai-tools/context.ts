export interface AiToolContext {
  casePath: string
  signal?: AbortSignal
  onProgress?: (message: string) => void
  conversationId?: string
  messageId?: string
}

export interface ToolExecutionOptions {
  signal?: AbortSignal
  onProgress?: (message: string) => void
  conversationId?: string
  messageId?: string
}
