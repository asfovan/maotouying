import { AlertTriangle, FileText, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { usePermissionStore } from "@/stores/permission-store"

export function PermissionInlinePrompt() {
  const pendingAsks = usePermissionStore((state) => state.pendingAsks)
  const decide = usePermissionStore((state) => state.decide)

  if (!pendingAsks.length) {
    return null
  }

  return (
    <div className="space-y-2">
      {pendingAsks.map((ask) => (
        <div
          key={ask.id}
          className={`rounded-lg border p-3 text-sm shadow-sm ${
            ask.highRisk
              ? "border-destructive/50 bg-destructive/5"
              : "border-border bg-background"
          }`}
        >
          <div className="flex items-start gap-2">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                ask.highRisk
                  ? "bg-destructive/10 text-destructive"
                  : "bg-primary/10 text-primary"
              }`}
            >
              {ask.highRisk ? (
                <AlertTriangle className="h-4 w-4" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className={ask.highRisk ? "font-medium text-destructive" : "font-medium"}>
                {ask.context.title}
              </p>
              {ask.context.description ? (
                <p className="text-xs text-muted-foreground">{ask.context.description}</p>
              ) : null}
              {ask.context.path ? (
                <p className="break-all rounded-md bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">
                  <FileText className="mr-1 inline h-3 w-3" />
                  {ask.context.path}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {ask.highRisk
                  ? "此操作不会被记住，每次都会询问。"
                  : "允许后将记住此选择，不再询问。"}
              </p>
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => decide(ask.id, "reject")}
            >
              <X />
              拒绝
            </Button>
            <Button
              type="button"
              variant={ask.highRisk ? "destructive" : "default"}
              size="sm"
              onClick={() => decide(ask.id, "allow")}
            >
              {ask.highRisk ? "允许此次" : "允许"}
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}
