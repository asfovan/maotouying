const workflowRunPermitBrand: unique symbol = Symbol("workflow-run-permit")

export type WorkflowRunPermit = Readonly<{
  id: string
  workflowKey: string
  userId: number
  [workflowRunPermitBrand]: true
}>

interface ActiveWorkflowRunPermit {
  permit: WorkflowRunPermit
  workflowKey: string
  userId: number
}

const activeWorkflowRunPermits = new Map<string, ActiveWorkflowRunPermit>()

export function issueWorkflowRunPermit(
  workflowKey: string,
  userId: number,
): WorkflowRunPermit {
  const permit = Object.freeze({
    id: crypto.randomUUID(),
    workflowKey,
    userId,
    [workflowRunPermitBrand]: true as const,
  })

  activeWorkflowRunPermits.set(permit.id, {
    permit,
    workflowKey,
    userId,
  })
  return permit
}

export function getActiveWorkflowRunPermit(
  permit: WorkflowRunPermit,
): ActiveWorkflowRunPermit | null {
  const active = activeWorkflowRunPermits.get(permit.id)
  return active?.permit === permit ? active : null
}

export function revokeWorkflowRunPermit(permit: WorkflowRunPermit): void {
  const active = activeWorkflowRunPermits.get(permit.id)
  if (active?.permit === permit) {
    activeWorkflowRunPermits.delete(permit.id)
  }
}

export function invalidateWorkflowRunPermits(): void {
  activeWorkflowRunPermits.clear()
}
