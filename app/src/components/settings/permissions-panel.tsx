import { useEffect } from "react"
import { RotateCcw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import type { PermissionTag } from "@/lib/permissions"
import { usePermissionStore } from "@/stores/permission-store"

const PERMISSION_LABELS: Record<PermissionTag, string> = {
  read_case: "读取案件资料",
  write_new_draft: "创建新草稿",
  overwrite_draft: "覆盖草稿",
  overwrite_material: "覆盖原始材料",
  overwrite_evidence: "覆盖证据材料",
}

function formatGrantedAt(timestamp?: number): string {
  if (!timestamp) {
    return "授权时间未知"
  }

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp))
}

export function PermissionsPanel() {
  const alwaysAllowed = usePermissionStore((state) => state.alwaysAllowed)
  const alwaysAllowedGrantedAt = usePermissionStore((state) => state.alwaysAllowedGrantedAt)
  const loadPersisted = usePermissionStore((state) => state.loadPersisted)
  const revokeAlways = usePermissionStore((state) => state.revokeAlways)

  useEffect(() => {
    void loadPersisted()
  }, [loadPersisted])

  return (
    <ScrollArea
      fadeEdges
      className="h-full [--scroll-fade-color:#FAF9F5]"
      viewportClassName="p-8"
    >
      <div className="mx-auto max-w-xl space-y-6">
        <div>
          <h2 className="mb-2 text-2xl font-bold">权限管理</h2>
          <p className="text-sm text-muted-foreground">
            管理 AI 工具已经记住的写入权限。撤销后，下次触发对应操作会重新询问。
          </p>
        </div>

        <div className="space-y-3 rounded-lg border p-4">
          <div className="space-y-1">
            <h3 className="font-semibold">总是允许</h3>
            <p className="text-xs text-muted-foreground">
              这些权限仅适用于草稿类写入，不包含原始材料或证据覆盖。
            </p>
          </div>

          {alwaysAllowed.length === 0 ? (
            <div className="rounded-md bg-muted px-3 py-4 text-sm text-muted-foreground">
              还没有已记住的权限。
            </div>
          ) : (
            <div className="space-y-2">
              {alwaysAllowed.map((tag) => (
                <div
                  key={tag}
                  className="flex items-center justify-between gap-3 rounded-md border bg-background p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium">
                      <ShieldCheck className="h-4 w-4 text-emphasis" />
                      <span>{PERMISSION_LABELS[tag]}</span>
                      <span className="font-mono text-xs text-muted-foreground">({tag})</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      上次授予于 {formatGrantedAt(alwaysAllowedGrantedAt[tag])}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void revokeAlways(tag)
                    }}
                  >
                    <RotateCcw />
                    撤销
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">不可被记住的权限</p>
          <p className="mt-1 text-muted-foreground">
            覆盖原始材料和覆盖证据材料属于高风险操作，每次都会在聊天中单独询问。
          </p>
        </div>
      </div>
    </ScrollArea>
  )
}
