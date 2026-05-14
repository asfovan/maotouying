import { useAppStore } from "@/stores/app-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"
import type { WorkflowView } from "@/lib/workflow-meta"

export function enterWorkflow(view: WorkflowView): void {
  if (view === "document-desensitization") {
    const documentDesensitizationState = useDocumentDesensitizationStore.getState()
    const appState = useAppStore.getState()
    const shouldPreserveExecution =
      appState.documentDesensitizationRunPending
      || Boolean(appState.documentDesensitizationFile)
      || isDocumentDesensitizingPhase(documentDesensitizationState.phase)
      || documentDesensitizationState.phase === "done"
      || documentDesensitizationState.phase === "error"

    if (!shouldPreserveExecution) {
      appState.setDocumentDesensitizationFile(null)
      documentDesensitizationState.resetToConfig()
    }
  }

  useAppStore.getState().setActiveView(view)
}
