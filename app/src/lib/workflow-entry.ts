import { useAppStore } from "@/stores/app-store"
import type { WorkflowConfig } from "@/lib/api/workflows"
import { getWorkflowActionDecision } from "@/lib/workflow-authorization"
import type { WorkflowMeta } from "@/lib/workflow-meta"
import { showToast } from "@/stores/toast-store"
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
      documentDesensitizationState.resetToHome()
    }
  }

  useAppStore.getState().setActiveView(view)
}

export function enterConfiguredWorkflow(
  meta: WorkflowMeta,
  config: WorkflowConfig,
): void {
  enterWorkflow(meta.view)
  const decision = getWorkflowActionDecision(config.key, "execute")
  if (!decision.allowed) {
    showToast(decision.message, decision.reason === "disabled" ? "warning" : "info")
  }
}
