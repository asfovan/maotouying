import { useEffect } from "react"
import { RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react"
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

const PERMISSION_DESCRIPTIONS: Partial<Record<PermissionTag, string>> = {
  write_new_draft: "允许 AI 在案件中创建新的草稿文件。",
  overwrite_draft: "允许 AI 更新已有草稿内容，不包含原始材料与证据文件。",
}

const HIGH_RISK_PERMISSIONS: readonly {
  tag: PermissionTag
  description: string
}[] = [
  {
    tag: "overwrite_material",
    description: "修改案件原始材料前，每次都会单独向你确认。",
  },
  {
    tag: "overwrite_evidence",
    description: "修改证据材料前，每次都会单独向你确认。",
  },
]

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
    <PermissionsContent
      alwaysAllowed={alwaysAllowed}
      alwaysAllowedGrantedAt={alwaysAllowedGrantedAt}
      onRevoke={(tag) => {
        void revokeAlways(tag)
      }}
    />
  )
}

interface PermissionsContentProps {
  alwaysAllowed: PermissionTag[]
  alwaysAllowedGrantedAt: Partial<Record<PermissionTag, number>>
  onRevoke: (tag: PermissionTag) => void
}

export function PermissionsContent({
  alwaysAllowed,
  alwaysAllowedGrantedAt,
  onRevoke,
}: PermissionsContentProps) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF9F5]">
      <header className="shrink-0 bg-[#FAF9F5] px-8 pt-8 pb-3">
        <h2 className="text-lg font-semibold">权限管理</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          管理 AI 已记住的写入授权；撤销后，下次执行对应操作时会重新询问。
        </p>
      </header>

      <ScrollArea
        fadeEdges
        className="min-h-0 flex-1 [--scroll-fade-color:#FAF9F5]"
      >
        <div className="mx-auto max-w-4xl space-y-8 px-8 pt-4 pb-10">
          <section className="space-y-4" data-persisted-permissions>
            <div className="flex min-w-0 items-end justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-medium text-foreground">已记住的权限</h3>
                <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                  仅草稿类写入可以长期记住，不会扩展到案件原始材料或证据。
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[#EEEEEA] px-2.5 py-1 text-[11px] tabular-nums text-muted-foreground">
                {alwaysAllowed.length} 项
              </span>
            </div>

            {alwaysAllowed.length === 0 ? (
              <div className="flex items-start gap-3 rounded-[18px] bg-[#EEEEEA] px-5 py-5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#FAF9F5] text-[#8E8980]">
                  <ShieldCheck className="size-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-medium text-foreground">暂无已记住的权限</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                    当你在权限确认中选择“总是允许”后，对应授权会显示在这里。
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {alwaysAllowed.map((tag) => (
                  <div
                    key={tag}
                    className="flex items-center justify-between gap-4 rounded-[18px] bg-[#EEEEEA] px-4 py-4"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#EEF5F0] text-[#287D46]">
                        <ShieldCheck className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-foreground">{PERMISSION_LABELS[tag]}</p>
                        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                          {PERMISSION_DESCRIPTIONS[tag] ?? "允许 AI 执行对应的案件写入操作。"}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground/75">
                          授权时间：{formatGrantedAt(alwaysAllowedGrantedAt[tag])}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 shrink-0 rounded-full bg-[#FBF4F3] px-3 text-[11px] font-normal text-[#9B514A] hover:bg-[#F6E9E7] hover:text-[#85433D]"
                      onClick={() => {
                        onRevoke(tag)
                      }}
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      撤销授权
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4 border-t border-[#E1DED7] pt-7" data-high-risk-permissions>
            <div>
              <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
                <ShieldAlert className="size-4 text-[#8B7455]" aria-hidden="true" />
                始终逐次确认
              </h3>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                高风险操作不会被记住，即使曾经允许，下一次执行时仍会再次询问。
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {HIGH_RISK_PERMISSIONS.map(({ tag, description }) => (
                <div key={tag} className="rounded-[16px] bg-[#EEEEEA] px-4 py-3.5">
                  <p className="text-xs font-medium text-foreground">{PERMISSION_LABELS[tag]}</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">{description}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </ScrollArea>
    </div>
  )
}
