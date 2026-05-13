import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  Clock3,
  DollarSign,
  FileText,
  Loader2,
  RefreshCw,
  Timer,
} from "lucide-react"
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingState } from "@/components/ui/loading-state"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { formatCurrency, formatDateTime, formatPercent } from "@/components/account/format"
import * as usageApi from "@/lib/api/usage"
import { USER_TIMEZONE } from "@/lib/api/usage"
import { getErrorMessage } from "@/lib/api-client"
import { showToast } from "@/stores/toast-store"
import type {
  DashboardModelsResponse,
  DashboardTrendResponse,
  ModelStat,
  PaginatedResponse,
  UsageLog,
  UserDashboardStats,
} from "@/lib/api/usage"

type RangePreset = "today" | "week" | "month" | "30d" | "custom"

type DateRange = {
  start_date: string
  end_date: string
}

const USAGE_PAGE_SIZE = 20
const RANGE_LABELS: Record<RangePreset, string> = {
  today: "当日",
  week: "本周",
  month: "本月",
  "30d": "近 30 天",
  custom: "自定义",
}

export function UsageTab() {
  const [rangePreset, setRangePreset] = useState<RangePreset>("today")
  const [dateRange, setDateRange] = useState<DateRange>(() => getPresetRange("today"))
  const [modelFilter, setModelFilter] = useState("")
  const [stats, setStats] = useState<UserDashboardStats | null>(null)
  const [trend, setTrend] = useState<DashboardTrendResponse | null>(null)
  const [models, setModels] = useState<DashboardModelsResponse | null>(null)
  const [usagePage, setUsagePage] = useState<PaginatedResponse<UsageLog> | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [logsLoading, setLogsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logsError, setLogsError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const loadRequestRef = useRef(0)
  const logsRequestRef = useRef(0)

  const modelOptions = useMemo(() => {
    const names = new Set<string>()
    for (const item of models?.models ?? []) {
      if (item.model) {
        names.add(item.model)
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [models])

  const topModels = useMemo(() => {
    return [...(models?.models ?? [])]
      .sort((a, b) => b.actual_cost - a.actual_cost || b.requests - a.requests)
      .slice(0, 10)
  }, [models])

  const totalModelRequests = useMemo(
    () => topModels.reduce((sum, item) => sum + safeNumber(item.requests), 0),
    [topModels],
  )
  const maxModelRequests = useMemo(
    () => Math.max(0, ...topModels.map((item) => safeNumber(item.requests))),
    [topModels],
  )

  const pageCount = useMemo(() => {
    if (!usagePage) {
      return 1
    }
    return Math.max(1, Math.ceil(usagePage.total / USAGE_PAGE_SIZE))
  }, [usagePage])

  const reloadAll = useCallback(
    async ({ silent = false, page = 1 }: { silent?: boolean; page?: number } = {}) => {
      const requestId = loadRequestRef.current + 1
      loadRequestRef.current = requestId
      logsRequestRef.current += 1
      if (silent) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError(null)
      setLogsError(null)

      try {
        const [statsData, trendData, modelsData, logsData] = await Promise.all([
          usageApi.getDashboardStats(),
          usageApi.getDashboardTrend({
            start_date: dateRange.start_date,
            end_date: dateRange.end_date,
            timezone: USER_TIMEZONE,
            granularity: "day",
          }),
          usageApi.getDashboardModels({
            start_date: dateRange.start_date,
            end_date: dateRange.end_date,
            timezone: USER_TIMEZONE,
          }),
          usageApi.listUsage({
            page,
            page_size: USAGE_PAGE_SIZE,
            model: modelFilter,
            start_date: dateRange.start_date,
            end_date: dateRange.end_date,
            timezone: USER_TIMEZONE,
          }),
        ])

        if (!mountedRef.current || loadRequestRef.current !== requestId) {
          return
        }

        setStats(statsData)
        setTrend(trendData)
        setModels(modelsData)
        setUsagePage(logsData)
      } catch (err) {
        if (mountedRef.current && loadRequestRef.current === requestId) {
          const message = getErrorMessage(err)
          if (silent) {
            showToast(message, "error")
          } else {
            setError(message)
          }
        }
      } finally {
        if (mountedRef.current && loadRequestRef.current === requestId) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [dateRange.end_date, dateRange.start_date, modelFilter],
  )

  const reloadUsagePage = useCallback(
    async (page: number) => {
      const requestId = logsRequestRef.current + 1
      logsRequestRef.current = requestId
      setLogsLoading(true)
      setLogsError(null)

      try {
        const result = await usageApi.listUsage({
          page,
          page_size: USAGE_PAGE_SIZE,
          model: modelFilter,
          start_date: dateRange.start_date,
          end_date: dateRange.end_date,
          timezone: USER_TIMEZONE,
        })
        if (mountedRef.current && logsRequestRef.current === requestId) {
          setUsagePage(result)
        }
      } catch (err) {
        if (mountedRef.current && logsRequestRef.current === requestId) {
          setLogsError(getErrorMessage(err))
        }
      } finally {
        if (mountedRef.current && logsRequestRef.current === requestId) {
          setLogsLoading(false)
        }
      }
    },
    [dateRange.end_date, dateRange.start_date, modelFilter],
  )

  useEffect(() => {
    void reloadAll({ page: 1 })
  }, [reloadAll])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      loadRequestRef.current += 1
      logsRequestRef.current += 1
    }
  }, [])

  useEffect(() => {
    if (modelFilter && models && !modelOptions.includes(modelFilter)) {
      setModelFilter("")
    }
  }, [modelFilter, modelOptions, models])

  function handlePresetChange(value: string | null) {
    if (value === null) {
      return
    }
    const preset = value as RangePreset
    setRangePreset(preset)
    if (preset !== "custom") {
      setDateRange(getPresetRange(preset))
      setModelFilter("")
    }
  }

  function handleStartDateChange(value: string) {
    if (!value) {
      return
    }
    setRangePreset("custom")
    setDateRange((current) => ({
      start_date: value,
      end_date: current.end_date < value ? value : current.end_date,
    }))
  }

  function handleEndDateChange(value: string) {
    if (!value) {
      return
    }
    setRangePreset("custom")
    setDateRange((current) => ({
      start_date: current.start_date > value ? value : current.start_date,
      end_date: value,
    }))
  }

  if (loading) {
    return <LoadingState text="加载用量..." />
  }

  if (error) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-8 py-8">
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
          <div className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => void reloadAll({ page: 1 })}
          >
            <RefreshCw className="h-4 w-4" />
            重试
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5 px-8 py-8">
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground">时间范围</Label>
            <Select value={rangePreset} onValueChange={handlePresetChange}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today">{RANGE_LABELS.today}</SelectItem>
                <SelectItem value="week">{RANGE_LABELS.week}</SelectItem>
                <SelectItem value="month">{RANGE_LABELS.month}</SelectItem>
                <SelectItem value="30d">{RANGE_LABELS["30d"]}</SelectItem>
                <SelectItem value="custom">{RANGE_LABELS.custom}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {rangePreset === "custom" ? (
            <DateRangeInputs
              idPrefix="usage-top"
              range={dateRange}
              onStartChange={handleStartDateChange}
              onEndChange={handleEndDateChange}
            />
          ) : null}
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CalendarDays className="h-3.5 w-3.5" />
            {dateRange.start_date} 至 {dateRange.end_date}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock3 className="h-3.5 w-3.5" />
            时区:{USER_TIMEZONE}
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void reloadAll({ silent: true, page: usagePage?.page ?? 1 })}
          disabled={refreshing}
        >
          {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          刷新
        </Button>
      </section>

      <StatsCards stats={stats} />

      <section className="rounded-lg border bg-card">
        <SectionHeader
          icon={BarChart3}
          title="趋势"
          subtitle={`${RANGE_LABELS[rangePreset]} · 请求数与实际费用`}
        />
        <div className="p-5">
          {trend?.trend.length ? (
            <div className="h-64 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={trend.trend}
                  margin={{ top: 8, right: 16, bottom: 8, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatAxisDate}
                    tick={{ fontSize: 12 }}
                    minTickGap={24}
                  />
                  <YAxis
                    yAxisId="left"
                    width={44}
                    tick={{ fontSize: 12 }}
                    allowDecimals={false}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    width={56}
                    tick={{ fontSize: 12 }}
                    tickFormatter={(value) => formatCurrency(Number(value)).replace("$", "")}
                  />
                  <ChartTooltip
                    formatter={formatTrendTooltip}
                    labelFormatter={(label) => `日期:${String(label)}`}
                  />
                  <Legend />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="requests"
                    name="请求数"
                    stroke="#2563eb"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4 }}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="actual_cost"
                    name="实际费用"
                    stroke="#059669"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState text="所选时间段内无趋势数据" />
          )}
        </div>
      </section>

      <section className="rounded-lg border bg-card">
        <SectionHeader
          icon={BarChart3}
          title="模型分布"
          subtitle="按实际费用与请求数排序的 Top 10"
        />
        <div className="space-y-3 p-5">
          {topModels.length ? (
            topModels.map((item) => (
              <ModelBar
                key={item.model}
                item={item}
                maxRequests={maxModelRequests}
                totalRequests={totalModelRequests}
              />
            ))
          ) : (
            <EmptyState text="所选时间段内无模型用量" />
          )}
        </div>
      </section>

      <section className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
          <div>
            <h3 className="text-base font-semibold">调用明细</h3>
            <p className="mt-1 text-xs text-muted-foreground">按创建时间倒序展示最近调用</p>
          </div>
          {logsLoading ? (
            <div className="flex items-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              加载中...
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-end gap-3 border-b bg-muted/20 p-4">
          <div className="min-w-48 space-y-1.5">
            <Label className="text-xs text-muted-foreground">模型</Label>
            <Select
              value={modelFilter}
              onValueChange={(value) => setModelFilter(value ?? "")}
              disabled={modelOptions.length === 0}
            >
              <SelectTrigger>
                <SelectValue placeholder="全部模型">
                  {() => modelFilter || "全部模型"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">全部模型</SelectItem>
                {modelOptions.map((model) => (
                  <SelectItem key={model} value={model}>
                    {model}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DateRangeInputs
            idPrefix="usage-filter"
            range={dateRange}
            onStartChange={handleStartDateChange}
            onEndChange={handleEndDateChange}
          />
        </div>

        {logsError ? (
          <div className="p-5">
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
              <div className="flex items-start gap-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{logsError}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={() => void reloadUsagePage(usagePage?.page ?? 1)}
              >
                <RefreshCw className="h-4 w-4" />
                重试
              </Button>
            </div>
          </div>
        ) : usagePage?.items.length ? (
          <UsageTable logs={usagePage.items} />
        ) : (
          <EmptyState text="所选条件下无调用记录" />
        )}

        {usagePage && usagePage.total > USAGE_PAGE_SIZE ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 text-sm">
            <span className="text-muted-foreground">共 {usagePage.total.toLocaleString()} 条</span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={usagePage.page <= 1 || logsLoading || refreshing}
                onClick={() => void reloadUsagePage(usagePage.page - 1)}
              >
                上一页
              </Button>
              <span className="min-w-16 text-center text-xs text-muted-foreground">
                {usagePage.page} / {pageCount}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={usagePage.page >= pageCount || logsLoading || refreshing}
                onClick={() => void reloadUsagePage(usagePage.page + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  )
}

function StatsCards({ stats }: { stats: UserDashboardStats | null }) {
  const cards = [
    {
      title: "今日请求",
      value: formatInteger(stats?.today_requests),
      subtitle: `RPM:${formatCompactNumber(stats?.rpm)}`,
      icon: FileText,
    },
    {
      title: "今日费用",
      value: formatCurrency(safeNumber(stats?.today_actual_cost)),
      subtitle: `今日 token:${formatCompactNumber(stats?.today_tokens)}`,
      icon: DollarSign,
    },
    {
      title: "累计请求",
      value: formatInteger(stats?.total_requests),
      subtitle: `Tokens:${formatCompactNumber(stats?.total_tokens)}`,
      icon: BarChart3,
    },
    {
      title: "累计费用",
      value: formatCurrency(safeNumber(stats?.total_actual_cost)),
      subtitle: `平均耗时:${formatDuration(stats?.average_duration_ms)}`,
      icon: Timer,
    },
  ]

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map(({ title, value, subtitle, icon: Icon }) => (
        <section key={title} className="rounded-lg border bg-card p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">{title}</span>
            <Icon className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-3 text-2xl font-semibold tracking-normal">{value}</div>
          <p className="mt-2 text-xs text-muted-foreground">{subtitle}</p>
        </section>
      ))}
    </div>
  )
}

function SectionHeader({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: typeof BarChart3
  title: string
  subtitle: string
}) {
  return (
    <div className="flex items-center gap-2 border-b p-5">
      <Icon className="h-4 w-4 text-muted-foreground" />
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
      </div>
    </div>
  )
}

function DateRangeInputs({
  idPrefix,
  range,
  onStartChange,
  onEndChange,
}: {
  idPrefix: string
  range: DateRange
  onStartChange: (value: string) => void
  onEndChange: (value: string) => void
}) {
  const startId = `${idPrefix}-start-date`
  const endId = `${idPrefix}-end-date`

  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1.5">
        <Label htmlFor={startId} className="text-xs text-muted-foreground">
          起始日期
        </Label>
        <Input
          id={startId}
          type="date"
          value={range.start_date}
          max={range.end_date}
          className="w-36"
          onChange={(event) => onStartChange(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={endId} className="text-xs text-muted-foreground">
          结束日期
        </Label>
        <Input
          id={endId}
          type="date"
          value={range.end_date}
          min={range.start_date}
          className="w-36"
          onChange={(event) => onEndChange(event.target.value)}
        />
      </div>
    </div>
  )
}

function ModelBar({
  item,
  maxRequests,
  totalRequests,
}: {
  item: ModelStat
  maxRequests: number
  totalRequests: number
}) {
  const requests = safeNumber(item.requests)
  const width = maxRequests > 0 ? Math.max(2, (requests / maxRequests) * 100) : 0
  const share = totalRequests > 0 ? requests / totalRequests : 0

  return (
    <div className="grid items-center gap-2 text-sm md:grid-cols-[minmax(12rem,1.4fr)_minmax(8rem,2fr)_7rem_7rem]">
      <div className="min-w-0 truncate font-medium" title={item.model}>
        {item.model || "-"}
      </div>
      <div className="h-2 overflow-hidden rounded bg-muted">
        <div className="h-full rounded bg-primary" style={{ width: `${width}%` }} />
      </div>
      <div className="text-right text-muted-foreground">
        {requests.toLocaleString()} 次
        <span className="ml-1 text-xs">({formatPercent(share)})</span>
      </div>
      <div className="text-right font-medium">{formatCurrency(safeNumber(item.actual_cost))}</div>
    </div>
  )
}

function UsageTable({ logs }: { logs: UsageLog[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-left text-sm">
        <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-medium">时间</th>
            <th className="px-4 py-3 font-medium">模型</th>
            <th className="px-4 py-3 font-medium">输入</th>
            <th className="px-4 py-3 font-medium">输出</th>
            <th className="px-4 py-3 font-medium">Tokens</th>
            <th className="px-4 py-3 font-medium">费用</th>
            <th className="px-4 py-3 font-medium">耗时</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {logs.map((log) => (
            <tr key={log.id} className="hover:bg-muted/20">
              <td className="px-4 py-3 text-muted-foreground">{formatDateTime(log.created_at)}</td>
              <td className="max-w-80 truncate px-4 py-3 font-medium" title={log.model}>
                {log.model || "-"}
              </td>
              <td className="px-4 py-3">{formatOptionalNumber(tokenValue(log, "prompt"))}</td>
              <td className="px-4 py-3">{formatOptionalNumber(tokenValue(log, "completion"))}</td>
              <td className="px-4 py-3">{formatOptionalNumber(log.total_tokens)}</td>
              <td className="px-4 py-3 font-medium">{formatCurrency(safeNumber(log.actual_cost))}</td>
              <td className="px-4 py-3 text-muted-foreground">{formatDuration(log.duration_ms)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function EmptyState({ text }: { text: string }) {
  return <div className="p-8 text-center text-sm text-muted-foreground">{text}</div>
}

function getPresetRange(preset: Exclude<RangePreset, "custom">): DateRange {
  const today = new Date()
  const end = toLocalDateString(today)

  if (preset === "today") {
    return { start_date: end, end_date: end }
  }

  if (preset === "month") {
    return {
      start_date: toLocalDateString(new Date(today.getFullYear(), today.getMonth(), 1)),
      end_date: end,
    }
  }

  if (preset === "30d") {
    return {
      start_date: toLocalDateString(addDays(today, -29)),
      end_date: end,
    }
  }

  const day = today.getDay()
  const mondayOffset = day === 0 ? -6 : 1 - day
  return {
    start_date: toLocalDateString(addDays(today, mondayOffset)),
    end_date: end,
  }
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}

function toLocalDateString(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function formatAxisDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value.slice(5)
  }
  return value
}

function formatTrendTooltip(value: unknown, name: unknown): [string, string] {
  const label = String(name)
  if (label === "实际费用") {
    return [formatCurrency(safeNumber(value)), label]
  }
  return [formatInteger(value), label]
}

function tokenValue(log: UsageLog, kind: "prompt" | "completion"): number | undefined {
  if (kind === "prompt") {
    return firstNumber(log.prompt_tokens, log.input_tokens)
  }
  return firstNumber(log.completion_tokens, log.output_tokens)
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return value
    }
  }
  return undefined
}

function safeNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function formatInteger(value: unknown): string {
  return safeNumber(value).toLocaleString()
}

function formatOptionalNumber(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "-"
  }
  return value.toLocaleString()
}

function formatCompactNumber(value: unknown): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(safeNumber(value))
}

function formatDuration(value: unknown): string {
  const ms = safeNumber(value)
  if (ms <= 0) {
    return "-"
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`
  }
  return `${(ms / 1000).toFixed(1)}s`
}

export default UsageTab
