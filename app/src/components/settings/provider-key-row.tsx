import type { ReactNode } from "react"
import { ChevronDown, CircleHelp } from "lucide-react"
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
  // 必填项只做 UI 强提示(红色 ★ + 空值时红框 + 红字),不在其他功能里拦截输入。
  required?: boolean
  // 必填项的简短说明,显示在 input 下方红字里。
  requiredHint?: string
}

interface CredentialKeyRowProps {
  label: ReactNode
  endpointHint: string
  configured: boolean
  help: ReactNode
  children: ReactNode
  headerAction?: ReactNode
  helpTitle?: string
  className?: string
  guideHelp?: boolean
}

export function CredentialKeyRow({
  label,
  endpointHint,
  configured,
  help,
  children,
  headerAction,
  helpTitle = "如何获取 API Key",
  className,
  guideHelp = false,
}: CredentialKeyRowProps) {
  const helpContent = (
    <CollapsibleContent
      className={cn(
        "mt-3 text-[11px] leading-5 text-muted-foreground",
        guideHelp
          ? "rounded-[16px] bg-[#EEEEEA] p-4"
          : "rounded-[14px] border border-[#E7E4DD] bg-[#FAF9F5] p-3",
      )}
    >
      <div className="mb-1 font-medium text-foreground">{helpTitle}</div>
      <div>{help}</div>
    </CollapsibleContent>
  )

  return (
    <Collapsible
      className={cn(
        "rounded-[22px] border border-[#E7E5DE] bg-[#FAF9F5] p-5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] transition-colors hover:border-[#D7D3CC]",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            configured ? "bg-emerald-500" : "bg-muted-foreground/30",
          )}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-xs font-medium">{label}</span>
            <span className="text-[11px] text-muted-foreground">{endpointHint}</span>
          </div>
        </div>
        {headerAction}
        {guideHelp ? (
          <CollapsibleTrigger
            aria-label={helpTitle}
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="group ml-auto h-8 shrink-0 rounded-full px-3 text-[11px] font-normal text-[#566B5F] hover:bg-[#EEF1ED] hover:text-[#42564B]"
              />
            }
          >
            配置指南
            <ChevronDown className="size-3.5 transition-transform group-data-[panel-open]:rotate-180" aria-hidden="true" />
          </CollapsibleTrigger>
        ) : (
          <CollapsibleTrigger
            aria-label={helpTitle}
            className={cn(
              "group inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors",
              "hover:bg-[#F2F0EB] hover:text-foreground",
              "data-[panel-open]:bg-[#F2F0EB] data-[panel-open]:text-foreground",
            )}
          >
            <CircleHelp className="h-4 w-4" />
          </CollapsibleTrigger>
        )}
      </div>

      {guideHelp ? helpContent : null}

      <div className="mt-3">{children}</div>

      {guideHelp ? null : helpContent}
    </Collapsible>
  )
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
    <CredentialKeyRow
      label={(
        <>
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
        </>
      )}
      endpointHint={row.endpointHint}
      configured={hasKey}
      help={row.help}
      headerAction={readOnly ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => void handleGoAccountKeys()}>
            去账户页查看
          </Button>
        ) : undefined}
    >
      <div className="space-y-1.5">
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
            "h-10 rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none",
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
    </CredentialKeyRow>
  )
}
