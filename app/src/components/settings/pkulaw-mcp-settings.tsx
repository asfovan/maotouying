import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  PlugZap,
  Save,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  cancelPkulawMcpProbe,
  listPkulawMcpServices,
  probePkulawMcp,
  type PkulawMcpProbeReport,
  type PkulawMcpProbeStatus,
  type PkulawMcpService,
  type PkulawMcpServiceProbeResult,
  type PkulawMcpServiceProbeStatus,
} from "@/commands/pkulaw-mcp"
import {
  getPkulawAccessToken,
  normalizePkulawAccessToken,
  savePkulawAccessToken,
} from "@/lib/pkulaw-mcp-credential"
import { openExternalUrl } from "@/lib/open-external-url"
import { useAuthStore } from "@/stores/auth-store"

const PKULAW_CONSOLE_URL = "https://mcp.pkulaw.com/console"

type SaveState =
  | { kind: "idle" }
  | { kind: "saved"; message: string }
  | { kind: "error"; message: string }

function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `pkulaw-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}

function safeNormalizeToken(value: string): string {
  try {
    return normalizePkulawAccessToken(value)
  } catch {
    return value.trim()
  }
}

export function PkulawMcpSettings() {
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const [services, setServices] = useState<PkulawMcpService[]>([])
  const [servicesError, setServicesError] = useState<string | null>(null)
  const [accessToken, setAccessToken] = useState("")
  const [savedAccessToken, setSavedAccessToken] = useState("")
  const [showAccessToken, setShowAccessToken] = useState(false)
  const [loadingCredential, setLoadingCredential] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" })
  const [probing, setProbing] = useState(false)
  const [probeError, setProbeError] = useState<string | null>(null)
  const [report, setReport] = useState<PkulawMcpProbeReport | null>(null)
  const mountedRef = useRef(false)
  const activeRequestIdRef = useRef<string | null>(null)

  const cancelActiveProbe = useCallback((updateState = true) => {
    const requestId = activeRequestIdRef.current
    activeRequestIdRef.current = null
    if (requestId) {
      void cancelPkulawMcpProbe(requestId).catch(() => undefined)
    }
    if (updateState && mountedRef.current) {
      setProbing(false)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void listPkulawMcpServices()
      .then((nextServices) => {
        if (mountedRef.current) {
          setServices(nextServices)
          setServicesError(null)
        }
      })
      .catch((error) => {
        if (mountedRef.current) {
          setServicesError(formatError(error))
        }
      })
    return () => {
      mountedRef.current = false
      cancelActiveProbe(false)
    }
  }, [cancelActiveProbe])

  useEffect(() => {
    cancelActiveProbe()
    setAccessToken("")
    setSavedAccessToken("")
    setShowAccessToken(false)
    setReport(null)
    setProbeError(null)
    setSaveState({ kind: "idle" })
    setLoadingCredential(true)

    if (userId === null) {
      setLoadingCredential(false)
      return
    }

    let current = true
    void getPkulawAccessToken(userId)
      .then((stored) => {
        if (!current || !mountedRef.current) {
          return
        }
        const value = stored ?? ""
        setAccessToken(value)
        setSavedAccessToken(value)
      })
      .catch((error) => {
        if (current && mountedRef.current) {
          setSaveState({ kind: "error", message: formatError(error) })
        }
      })
      .finally(() => {
        if (current && mountedRef.current) {
          setLoadingCredential(false)
        }
      })

    return () => {
      current = false
      cancelActiveProbe(false)
    }
  }, [cancelActiveProbe, userId])

  const normalizedDraft = safeNormalizeToken(accessToken)
  const hasUnsavedChanges = normalizedDraft !== savedAccessToken
  const canUseToken = userId !== null && normalizedDraft.length > 0 && !loadingCredential

  const handleTokenChange = useCallback((value: string) => {
    cancelActiveProbe()
    setAccessToken(value)
    setReport(null)
    setProbeError(null)
    setSaveState({ kind: "idle" })
  }, [cancelActiveProbe])

  const handleSave = useCallback(async () => {
    if (userId === null || saving) {
      return
    }
    cancelActiveProbe()
    setSaving(true)
    setSaveState({ kind: "idle" })
    try {
      const saved = await savePkulawAccessToken(userId, accessToken)
      if (!mountedRef.current || useAuthStore.getState().user?.id !== userId) {
        return
      }
      const value = saved ?? ""
      setAccessToken(value)
      setSavedAccessToken(value)
      setSaveState({
        kind: "saved",
        message: saved ? "Access Token 已安全保存" : "已删除北大法宝 Access Token",
      })
    } catch (error) {
      if (mountedRef.current) {
        setSaveState({ kind: "error", message: formatError(error) })
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }, [accessToken, cancelActiveProbe, saving, userId])

  const handleProbe = useCallback(async () => {
    if (userId === null || probing) {
      return
    }
    let token: string
    try {
      token = normalizePkulawAccessToken(accessToken)
    } catch (error) {
      setProbeError(formatError(error))
      return
    }
    if (!token) {
      setProbeError("请先填写北大法宝 Access Token")
      return
    }

    cancelActiveProbe()
    const requestId = createRequestId()
    activeRequestIdRef.current = requestId
    setProbing(true)
    setProbeError(null)
    setReport(null)
    try {
      const nextReport = await probePkulawMcp({ requestId, accessToken: token })
      if (
        mountedRef.current
        && activeRequestIdRef.current === requestId
        && useAuthStore.getState().user?.id === userId
      ) {
        setReport(nextReport)
      }
    } catch (error) {
      if (mountedRef.current && activeRequestIdRef.current === requestId) {
        setProbeError(formatError(error))
      }
    } finally {
      if (mountedRef.current && activeRequestIdRef.current === requestId) {
        activeRequestIdRef.current = null
        setProbing(false)
      }
    }
  }, [accessToken, cancelActiveProbe, probing, userId])

  return (
    <PkulawMcpSettingsContent
      services={services}
      servicesError={servicesError}
      accessToken={accessToken}
      showAccessToken={showAccessToken}
      loadingCredential={loadingCredential}
      saving={saving}
      saveState={saveState}
      probing={probing}
      probeError={probeError}
      report={report}
      hasUnsavedChanges={hasUnsavedChanges}
      canUseToken={canUseToken}
      onAccessTokenChange={handleTokenChange}
      onToggleAccessToken={() => setShowAccessToken((visible) => !visible)}
      onSave={() => void handleSave()}
      onProbe={() => void handleProbe()}
    />
  )
}

export interface PkulawMcpSettingsContentProps {
  services: PkulawMcpService[]
  servicesError: string | null
  accessToken: string
  showAccessToken: boolean
  loadingCredential: boolean
  saving: boolean
  saveState: SaveState
  probing: boolean
  probeError: string | null
  report: PkulawMcpProbeReport | null
  hasUnsavedChanges: boolean
  canUseToken: boolean
  onAccessTokenChange: (value: string) => void
  onToggleAccessToken: () => void
  onSave: () => void
  onProbe: () => void
}

export function PkulawMcpSettingsContent({
  services,
  servicesError,
  accessToken,
  showAccessToken,
  loadingCredential,
  saving,
  saveState,
  probing,
  probeError,
  report,
  hasUnsavedChanges,
  canUseToken,
  onAccessTokenChange,
  onToggleAccessToken,
  onSave,
  onProbe,
}: PkulawMcpSettingsContentProps) {
  const resultsByService = useMemo(
    () => new Map(report?.services.map((result) => [result.serviceId, result]) ?? []),
    [report],
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF9F5]">
      <header className="shrink-0 bg-[#FAF9F5] px-8 pt-8 pb-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">北大法宝</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              保存当前猫头鹰账号的 Access Token，并检测 9 个 MCP 服务的初始化与工具列表链路。
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 rounded-full bg-transparent text-[11px] font-normal shadow-none"
            onClick={() => void openExternalUrl(PKULAW_CONSOLE_URL)}
          >
            <ExternalLink aria-hidden="true" />
            北大法宝控制台
          </Button>
        </div>
      </header>

      <ScrollArea fadeEdges className="min-h-0 flex-1 [--scroll-fade-color:#FAF9F5]">
        <div className="mx-auto max-w-4xl space-y-7 px-8 pt-4 pb-10">
          <section className="rounded-[18px] bg-[#EEEEEA] p-5" data-pkulaw-credential>
            <div className="flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#FAF9F5] text-[#566B5F]">
                <KeyRound className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium text-foreground">Access Token</h3>
                    <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                      完整 Authorization 值按猫头鹰账号隔离保存在系统凭据管理器中，统一格式为 Bearer + 空格 + Token。
                    </p>
                  </div>
                  {hasUnsavedChanges ? <Badge variant="warning" size="xs">未保存</Badge> : null}
                </div>

                <div className="mt-4 flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Input
                      id="pkulawAccessToken"
                      type={showAccessToken ? "text" : "password"}
                      value={accessToken}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={loadingCredential ? "正在读取..." : "Bearer YOUR_ACCESS_TOKEN"}
                      disabled={loadingCredential || saving}
                      className="h-9 bg-[#FAF9F5] pr-9 font-mono text-xs"
                      onChange={(event) => onAccessTokenChange(event.target.value)}
                    />
                    <Button
                      type="button"
                      unstyled
                      className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-[min(var(--radius-md),12px)] text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                      tooltip={showAccessToken ? "隐藏 Token" : "显示 Token"}
                      onClick={onToggleAccessToken}
                      disabled={loadingCredential}
                      aria-pressed={showAccessToken}
                    >
                      <span className="relative size-4">
                        <Eye
                          className={`absolute inset-0 size-4 transition-opacity ${showAccessToken ? "opacity-0" : "opacity-100"}`}
                          aria-hidden="true"
                        />
                        <EyeOff
                          className={`absolute inset-0 size-4 transition-opacity ${showAccessToken ? "opacity-100" : "opacity-0"}`}
                          aria-hidden="true"
                        />
                      </span>
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9 shrink-0 bg-[#FAF9F5] text-xs font-normal shadow-none"
                    disabled={loadingCredential || saving || !hasUnsavedChanges}
                    onClick={onSave}
                  >
                    {saving ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
                    {saving ? "保存中" : "保存配置"}
                  </Button>
                  <Button
                    type="button"
                    className="h-9 shrink-0 text-xs font-normal"
                    disabled={!canUseToken || probing}
                    onClick={onProbe}
                  >
                    {probing ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <PlugZap aria-hidden="true" />}
                    {probing ? "检测中" : "检测全部服务"}
                  </Button>
                </div>

                {saveState.kind !== "idle" ? (
                  <InlineMessage kind={saveState.kind} message={saveState.message} />
                ) : null}
                {probeError ? <InlineMessage kind="error" message={probeError} /> : null}
                {report ? <ProbeSummary report={report} /> : null}
              </div>
            </div>
          </section>

          <section className="space-y-4" data-pkulaw-services>
            <div className="flex items-end justify-between gap-4">
              <div>
                <h3 className="text-sm font-medium text-foreground">MCP 服务链路</h3>
                <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                  优先按官方 CLI 方式直接读取 tools/list；若服务要求标准会话，再执行 initialize
                  与 tools/list。全程不调用真实工具，不消耗工具调用积分。
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[#EEEEEA] px-2.5 py-1 text-[11px] tabular-nums text-muted-foreground">
                {services.length || 9} 项
              </span>
            </div>

            {servicesError ? (
              <InlineMessage kind="error" message={`服务清单读取失败：${servicesError}`} />
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              {services.map((service) => (
                <ServiceProbeCard
                  key={service.id}
                  service={service}
                  result={resultsByService.get(service.id)}
                  probing={probing}
                />
              ))}
              {services.length === 0 && !servicesError ? (
                <div className="col-span-full flex items-center justify-center gap-2 rounded-[16px] bg-[#EEEEEA] px-4 py-8 text-xs text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  正在读取固定服务清单...
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </ScrollArea>
    </div>
  )
}

function InlineMessage({ kind, message }: { kind: "saved" | "error"; message: string }) {
  const success = kind === "saved"
  return (
    <div className={`mt-3 flex items-start gap-2 text-[11px] ${success ? "text-[#287D46]" : "text-[#85433D]"}`}>
      {success ? (
        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 break-words">{message}</span>
    </div>
  )
}

const PROBE_SUMMARIES: Record<PkulawMcpProbeStatus, { label: string; detail: string; variant: "success" | "warning" | "destructive" | "neutral" }> = {
  connected: {
    label: "链路通畅",
    detail: "9 个服务均已通过标准握手或官方兼容模式返回工具列表。",
    variant: "success",
  },
  partial: {
    label: "部分通畅",
    detail: "至少一个服务可用，请查看各服务结果确认订阅范围。",
    variant: "warning",
  },
  unauthorized: {
    label: "Token 无效",
    detail: "全部服务均拒绝鉴权，请检查 Token 是否正确或已过期。",
    variant: "destructive",
  },
  no_access: {
    label: "服务未开通",
    detail: "当前 Token 所属账号未开通相关服务，或服务订阅已过期。",
    variant: "warning",
  },
  unavailable: {
    label: "暂不可用",
    detail: "服务返回了无法进一步归类的错误，请查看各服务结果。",
    variant: "neutral",
  },
  network_error: {
    label: "网络失败",
    detail: "Rust 后端无法连接北大法宝网关，请检查代理、防火墙或 DNS。",
    variant: "destructive",
  },
  timeout: {
    label: "连接超时",
    detail: "北大法宝网关未在检测时限内响应，请稍后重试。",
    variant: "warning",
  },
  rate_limited: {
    label: "请求受限",
    detail: "北大法宝网关正在限流，请稍后重试。",
    variant: "warning",
  },
  protocol_error: {
    label: "协议异常",
    detail: "网关响应未匹配官方 CLI 或标准 MCP 格式。",
    variant: "destructive",
  },
  server_error: {
    label: "网关异常",
    detail: "北大法宝网关返回了服务器错误，请稍后重试。",
    variant: "destructive",
  },
}

function ProbeSummary({ report }: { report: PkulawMcpProbeReport }) {
  const summary = PROBE_SUMMARIES[report.status]
  return (
    <div className="mt-4 rounded-[14px] bg-[#FAF9F5] px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant={summary.variant} size="sm">{summary.label}</Badge>
          <span className="truncate text-[11px] text-muted-foreground">{summary.detail}</span>
        </div>
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/70">
          {(report.durationMs / 1000).toFixed(1)} 秒
        </span>
      </div>
    </div>
  )
}

const SERVICE_STATUS: Record<PkulawMcpServiceProbeStatus, { label: string; variant: "success" | "warning" | "pending" | "destructive" | "neutral" }> = {
  success: { label: "可用", variant: "success" },
  unauthorized: { label: "鉴权失败", variant: "destructive" },
  forbidden: { label: "未开通", variant: "warning" },
  not_found: { label: "端点异常", variant: "destructive" },
  rate_limited: { label: "已限流", variant: "warning" },
  timeout: { label: "超时", variant: "pending" },
  cancelled: { label: "已取消", variant: "neutral" },
  network_error: { label: "网络失败", variant: "destructive" },
  protocol_error: { label: "协议失败", variant: "destructive" },
  server_error: { label: "网关异常", variant: "destructive" },
  unavailable: { label: "不可用", variant: "neutral" },
}

function ServiceProbeCard({
  service,
  result,
  probing,
}: {
  service: PkulawMcpService
  result?: PkulawMcpServiceProbeResult
  probing: boolean
}) {
  const status = result ? SERVICE_STATUS[result.status] : null
  return (
    <div className="min-w-0 rounded-[16px] bg-[#EEEEEA] px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-foreground">{service.displayName}</p>
          <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-muted-foreground">
            {service.description}
          </p>
        </div>
        {probing && !result ? (
          <Badge variant="pending" size="xs">
            <LoaderCircle className="size-2.5 animate-spin" aria-hidden="true" />
            检测中
          </Badge>
        ) : status ? (
          <Badge variant={status.variant} size="xs">{status.label}</Badge>
        ) : (
          <Badge variant="muted" size="xs">未检测</Badge>
        )}
      </div>
      <p className="mt-3 truncate font-mono text-[10px] text-muted-foreground/70">
        {result?.endpoint ?? service.endpoint}
      </p>
      {result ? (
        <div className="mt-2 border-t border-[#DCD9D2] pt-2">
          <p className="text-[11px] leading-5 text-muted-foreground">{result.message}</p>
          {result.status === "success" && result.toolNames.length > 0 ? (
            <p className="mt-1 line-clamp-2 font-mono text-[10px] leading-4 text-muted-foreground/70">
              {result.toolNames.join(" · ")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
