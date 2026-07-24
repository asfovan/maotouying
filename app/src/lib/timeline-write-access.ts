import {
  assertWorkflowAction,
  assertWorkflowRunPermit,
  type WorkflowRunPermit,
} from "@/lib/workflow-authorization"

export const TIMELINE_WORKFLOW_KEY = "timeline"

export function assertTimelineWriteAccess(permit?: WorkflowRunPermit): void {
  if (permit) {
    assertWorkflowRunPermit(permit, TIMELINE_WORKFLOW_KEY)
    return
  }
  assertWorkflowAction(TIMELINE_WORKFLOW_KEY, "mutate")
}
