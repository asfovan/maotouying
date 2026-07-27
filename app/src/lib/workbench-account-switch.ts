import { stopAuthenticationRuntime } from "@/lib/auth-runtime"
import { invalidateWorkflowRunPermits } from "@/lib/workflow-run-permit-registry"
import { DEFAULT_LLM_CONFIG, useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"
import { useEditorSessionStore } from "@/stores/editor-session-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { useOcrCacheStore } from "@/stores/ocr-cache-store"
import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"

export function discardWorkbenchForAccountSwitch(): void {
  stopAuthenticationRuntime()
  invalidateWorkflowRunPermits()
  useEditorSessionStore.getState().clearMatching()
  useChatStore.getState().reset()
  useDocumentDesensitizationStore.getState().clearForAccountChange()
  useEvidenceBookStore.getState().resetForNewCase("")
  useOcrCacheStore.getState().reset()
  useTimelineGenerationStore.getState().initializeForCase(null)

  const app = useAppStore.getState()
  app.setLlmConfig({
    ...DEFAULT_LLM_CONFIG,
    apiKeys: { ...DEFAULT_LLM_CONFIG.apiKeys },
    baiduOcr: { ...DEFAULT_LLM_CONFIG.baiduOcr },
  })
  app.setCurrentCase(null)
  app.setFileTree([])
  app.setSelectedFile(null)
  app.setFileContent("")
  app.resetWorkspaceSession()
  app.setSearchQuery("")
  app.setContractReviewFile(null)
  app.setDocumentDesensitizationFile(null)
}
