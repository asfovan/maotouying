import type { ReactNode } from "react"
import { CircleHelp } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useRequireAuth } from "@/hooks/use-require-auth"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import type { ProviderId } from "@/lib/zhenguo-models"

export interface ProviderKeyRowData {
  id: string
  label: string
  endpointHint: string
  providerIds: readonly ProviderId[]
  help: ReactNode
  // 必填项:GLM 提供 OCR 与联网搜索两项核心能力,猫头鹰强依赖,
  // 这里只做 UI 强提示(红色 ★ + 空值时红框 + 红字),不在其他功能里拦截输入。
  required?: boolean
  // 必填项的简短说明,显示在 input 下方红字里。
  requiredHint?: string
}

interface ProviderKeyRowProps {
  row: ProviderKeyRowData
  value: string
  onChange: (providerIds: readonly ProviderId[], value: string) => void
  onCommit: () => void
  readOnly?: boolean
}

export function ProviderKeyRow({
  row,
  value,
  onChange,
  onCommit,
  readOnly = false,
}: ProviderKeyRowProps) {
  const hasKey = value.trim().length > 0
  const inputId = `apiKey-${row.id}`
  const showRequiredWarning = !!row.required && !readOnly && !hasKey
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setAccountTab = useAppStore((s) => s.setAccountTab)
  const requireAuth = useRequireAuth()

  async function handleGoAccountKeys() {
    const ok = await requireAuth("访问账户页需先登录")
    if (!ok) {
      return
    }
    setAccountTab("keys")
    setActiveView("account")
  }

  return (
    <Collapsible className="rounded-lg border bg-card p-4 transition-colors hover:border-foreground/20">
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            hasKey ? "bg-emerald-500" : "bg-muted-foreground/30",
          )}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-medium">
              {row.label}
              {row.required && (
                <span
                  className="ml-1 text-red-600 dark:text-red-400"
                  aria-label="必填"
                  title="必填"
                >
                  *
                </span>
              )}
            </span>
            <span className="text-xs text-muted-foreground">{row.endpointHint}</span>
          </div>
        </div>
        {readOnly ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => void handleGoAccountKeys()}>
            去账户页查看
          </Button>
        ) : null}
        <CollapsibleTrigger
          aria-label="如何获取 API Key"
          className={cn(
            "group inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors",
            "hover:bg-accent hover:text-foreground",
            "data-[panel-open]:bg-accent data-[panel-open]:text-foreground",
          )}
        >
          <CircleHelp className="h-4 w-4" />
        </CollapsibleTrigger>
      </div>

      <div className="mt-3 space-y-1.5">
        <Label htmlFor={inputId} className="sr-only">
          {row.label} API Key
        </Label>
        <Input
          id={inputId}
          type="password"
          value={value}
          readOnly={readOnly}
          disabled={readOnly}
          onBlur={readOnly ? undefined : onCommit}
          onChange={
            readOnly
              ? undefined
              : (event) => onChange(row.providerIds, event.target.value)
          }
          placeholder={readOnly ? "已由账户自动管理" : hasKey ? "" : `填写 ${row.label} API Key`}
          className={cn(
            showRequiredWarning &&
              "border-red-500 focus-visible:ring-red-500 dark:border-red-400 dark:focus-visible:ring-red-400",
          )}
        />
        {showRequiredWarning && (
          <p className="text-xs text-red-600 dark:text-red-400">
            {row.requiredHint ?? "该 Key 为猫头鹰必填项，请先填写后再使用相关功能。"}
          </p>
        )}
      </div>

      <CollapsibleContent className="mt-3 rounded-md border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
        <div className="mb-1 font-medium text-foreground">如何获取 API Key</div>
        <div>{row.help}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
