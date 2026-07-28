export type RechargeDialogStage = "creating" | "waiting" | "success" | "timeout"

export function hasRechargeDialogContent(
  stage: RechargeDialogStage,
  hasOrder: boolean,
): boolean {
  return stage === "timeout"
    || ((stage === "waiting" || stage === "success") && hasOrder)
}
