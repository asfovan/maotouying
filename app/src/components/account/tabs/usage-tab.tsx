import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  BarChart3,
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
import { LoadingState } from "@/components/ui/loading-state"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatCurrency, formatDateTime, formatPercent } from "@/components/account/format"
import * as usageApi from "@/lib/api/usage"
import { USER_TIMEZONE } from "@/lib/api/usage"
import { getErrorMessage } from "@/lib/api-client"
import { showErrorToast } from "@/stores/toast-store"
import type {
  DashboardModelsResponse,
  DashboardTrendResponse,
  ModelStat,
  PaginatedResponse,
  UsageLog,
  UserDashboardStats,
} from "@/lib/api/usage"

type RangePreset = "24h" | "7d" | "30d" | "all"

type DateRange = {
  start_date: string
  end_date: string
}

const USAGE_PAGE_SIZE = 20
const ALL_USAGE_START_DATE = "1970-01-01"
const RANGE_LABELS: Record<RangePreset, string> = {
  "24h": "24h",
  "7d": "近 7 天",
  "30d": "近 30 天",
  all: "全部",
}

export function UsageTab() {
  const [activeSection, setActiveSection] = useState<"overview" | "details">("overview")
  const [rangePreset, setRangePreset] = useState<RangePreset>("24h")
  const [dateRange, setDateRange] = useState<DateRange>(() => getPresetRange("24h"))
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
            granularity: rangePreset === "24h" ? "hour" : "day",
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
          if (silent) {
            showErrorToast(err)
          } else {
            setError(getErrorMessage(err))
          }
        }
      } finally {
        if (mountedRef.current && loadRequestRef.current === requestId) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [dateRange.end_date, dateRange.start_date, modelFilter, rangePreset],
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
    setDateRange(getPresetRange(preset))
  }

  return (
    <Tabs
      value={activeSection}
      onValueChange={(value) => {
        if (value === "overview" || value === "details") {
          setActiveSection(value)
        }
      }}
      className="mx-auto w-full max-w-5xl gap-6 px-8 pb-10 pt-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <TabsList
          className="relative h-9 rounded-full bg-[#EFEEE9] p-1"
          aria-label="用量内容"
        >
          <TabsIndicator className="rounded-full bg-white shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
          <TabsTrigger
            value="overview"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            总览
          </TabsTrigger>
          <TabsTrigger
            value="details"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            明细
          </TabsTrigger>
        </TabsList>

        <div className="flex min-w-0 items-center justify-end gap-2">
          <Tabs
            value={rangePreset}
            onValueChange={handlePresetChange}
            className="w-auto gap-0"
          >
            <TabsList
              className="relative h-8 rounded-full bg-[#EFEEE9] p-1"
              aria-label="用量时间范围"
            >
              <TabsIndicator className="rounded-full bg-white shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              {(Object.keys(RANGE_LABELS) as RangePreset[]).map((preset) => (
                <TabsTrigger
                  key={preset}
                  value={preset}
                  className="z-10 h-6 flex-none rounded-full px-3 text-[11px] font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
                >
                  {RANGE_LABELS[preset]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            tooltip={activeSection === "overview" ? "刷新用量总览" : "刷新调用明细"}
            className="shrink-0 text-[#969791] hover:bg-[#EFEEE9] hover:text-foreground"
            onClick={() => void reloadAll({ silent: true, page: usagePage?.page ?? 1 })}
            disabled={loading || refreshing || logsLoading}
          >
            {refreshing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
          </Button>
        </div>
      </div>

      {loading ? <LoadingState text="加载用量..." /> : null}

      {!loading && error ? (
        <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4">
          <div className="flex items-start gap-2 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4 text-xs"
            onClick={() => void reloadAll({ page: 1 })}
          >
            <RefreshCw className="size-4" />
            重试
          </Button>
        </div>
      ) : null}

      {!loading && !error ? (
        <>
          <TabsContent value="overview" className="flex min-w-0 flex-col gap-6">
            <StatsCards stats={stats} />

            <Tabs defaultValue="cost" className="min-w-0 gap-5">
              <TabsList variant="line" className="h-8 gap-5 p-0">
                <TabsTrigger
                  value="cost"
                  className="h-8 flex-none px-0 text-xs font-normal data-active:text-foreground group-data-horizontal/tabs:after:bottom-0"
                >
                  费用趋势
                </TabsTrigger>
                <TabsTrigger
                  value="models"
                  className="h-8 flex-none px-0 text-xs font-normal data-active:text-foreground group-data-horizontal/tabs:after:bottom-0"
                >
                  模型分布
                </TabsTrigger>
              </TabsList>

              <TabsContent value="cost" className="min-w-0">
                <section className="min-w-0 py-1">
                  <div>
                    <p className="text-xs text-muted-foreground/70">
                      {RANGE_LABELS[rangePreset]} · 请求数与实际费用
                    </p>
                  </div>
                  <div className="mt-6">
                    {trend?.trend.length ? (
                      <div className="h-64 min-w-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart
                            data={trend.trend}
                            margin={{ top: 8, right: 16, bottom: 8, left: 0 }}
                          >
                            <CartesianGrid
                              vertical={false}
                              strokeDasharray="4 4"
                              stroke="#D8D6CF"
                            />
                            <XAxis
                              dataKey="date"
                              tickFormatter={formatAxisDate}
                              tick={{ fontSize: 10, fill: "#6F726D" }}
                              tickLine={false}
                              axisLine={{ stroke: "#C9C7C0" }}
                              minTickGap={24}
                            />
                            <YAxis
                              yAxisId="left"
                              width={44}
                              tick={{ fontSize: 10, fill: "#6F726D" }}
                              tickLine={false}
                              axisLine={false}
                              allowDecimals={false}
                            />
                            <YAxis
                              yAxisId="right"
                              orientation="right"
                              width={56}
                              tick={{ fontSize: 10, fill: "#6F726D" }}
                              tickLine={false}
                              axisLine={false}
                              tickFormatter={(value) => formatCurrency(Number(value)).replace("$", "")}
                            />
                            <ChartTooltip
                              formatter={formatTrendTooltip}
                              labelFormatter={(label) => `日期：${String(label)}`}
                            />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Line
                              yAxisId="left"
                              type="monotone"
                              dataKey="requests"
                              name="请求数"
                              stroke="#566B5F"
                              strokeWidth={2.25}
                              dot={false}
                              activeDot={{ r: 4 }}
                            />
                            <Line
                              yAxisId="right"
                              type="monotone"
                              dataKey="actual_cost"
                              name="实际费用"
                              stroke="#A8723F"
                              strokeWidth={2.25}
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
              </TabsContent>

              <TabsContent value="models" className="min-w-0">
                <section className="min-w-0 py-1">
                  <div>
                    <p className="text-xs text-muted-foreground/70">
                      按实际费用与请求数排序的 Top 10
                    </p>
                  </div>
                  <div className="mt-6 space-y-4">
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
              </TabsContent>
            </Tabs>
          </TabsContent>

          <TabsContent value="details" className="flex min-w-0 flex-col gap-6">
            <section className="min-w-0">
              <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-medium">调用明细</h3>
                  <p className="mt-1.5 text-xs text-muted-foreground/70">
                    按创建时间倒序展示最近调用
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {logsLoading ? (
                    <div className="flex items-center text-xs text-muted-foreground">
                      <Loader2 className="mr-2 size-3.5 animate-spin" />
                      加载中...
                    </div>
                  ) : null}
                  <Select
                    value={modelFilter}
                    onValueChange={(value) => setModelFilter(value ?? "")}
                    disabled={modelOptions.length === 0}
                  >
                    <SelectTrigger className="w-52 bg-white text-xs" aria-label="筛选模型">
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
              </div>

              {logsError ? (
                <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4">
                  <div className="flex items-start gap-2 text-xs text-destructive">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <span>{logsError}</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-4 text-xs"
                    onClick={() => void reloadUsagePage(usagePage?.page ?? 1)}
                  >
                    <RefreshCw className="size-4" />
                    重试
                  </Button>
                </div>
              ) : usagePage?.items.length ? (
                <UsageTable logs={usagePage.items} />
              ) : (
                <EmptyState text="所选条件下无调用记录" />
              )}

              {usagePage && usagePage.total > USAGE_PAGE_SIZE ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7E5DE] py-4 text-xs">
                  <span className="text-muted-foreground">
                    共 {usagePage.total.toLocaleString()} 条
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs font-normal"
                      disabled={usagePage.page <= 1 || logsLoading || refreshing}
                      onClick={() => void reloadUsagePage(usagePage.page - 1)}
                    >
                      上一页
                    </Button>
                    <span className="min-w-16 text-center text-muted-foreground">
                      {usagePage.page} / {pageCount}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs font-normal"
                      disabled={usagePage.page >= pageCount || logsLoading || refreshing}
                      onClick={() => void reloadUsagePage(usagePage.page + 1)}
                    >
                      下一页
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>
          </TabsContent>
        </>
      ) : null}
    </Tabs>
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
    <div className="grid grid-cols-4 gap-3">
      {cards.map(({ title, value, subtitle, icon: Icon }) => (
        <section
          key={title}
          className="min-w-0 rounded-2xl bg-[#EEEEEA] px-5 py-4"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{title}</span>
            <Icon className="size-4 text-[#7D8E84]" />
          </div>
          <div className="mt-4 text-[26px] font-medium tracking-tight tabular-nums">{value}</div>
          <p className="mt-2 text-xs text-muted-foreground/70">{subtitle}</p>
        </section>
      ))}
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
    <div className="grid items-center gap-3 text-xs md:grid-cols-[minmax(12rem,1.4fr)_minmax(8rem,2fr)_7rem_7rem]">
      <div className="min-w-0 truncate text-foreground" title={item.model}>
        {item.model || "-"}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[#EFEEE9]">
        <div className="h-full rounded-full bg-[#566B5F]" style={{ width: `${width}%` }} />
      </div>
      <div className="text-right text-muted-foreground tabular-nums">
        {requests.toLocaleString()} 次
        <span className="ml-1 text-[11px]">({formatPercent(share)})</span>
      </div>
      <div className="text-right text-foreground tabular-nums">
        {formatCurrency(safeNumber(item.actual_cost))}
      </div>
    </div>
  )
}

function UsageTable({ logs }: { logs: UsageLog[] }) {
  return (
    <Table className="min-w-[860px]">
      <TableHeader className="text-xs text-muted-foreground">
        <TableRow className="border-[#E7E5DE] hover:bg-transparent">
          <TableHead className="h-auto px-0 pb-3 text-xs font-medium text-foreground">时间</TableHead>
          <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">模型</TableHead>
          <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">输入</TableHead>
          <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">输出</TableHead>
          <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">Tokens</TableHead>
          <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">费用</TableHead>
          <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">耗时</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {logs.map((log) => (
          <TableRow key={log.id} className="border-[#E7E5DE] hover:bg-transparent">
            <TableCell className="px-0 py-5 text-xs text-muted-foreground">
              {formatDateTime(log.created_at)}
            </TableCell>
            <TableCell className="max-w-80 truncate px-4 py-5 text-xs" title={log.model}>
              {log.model || "-"}
            </TableCell>
            <TableCell className="px-4 py-5 text-xs tabular-nums">
              {formatOptionalNumber(tokenValue(log, "prompt"))}
            </TableCell>
            <TableCell className="px-4 py-5 text-xs tabular-nums">
              {formatOptionalNumber(tokenValue(log, "completion"))}
            </TableCell>
            <TableCell className="px-4 py-5 text-xs tabular-nums">
              {formatOptionalNumber(log.total_tokens)}
            </TableCell>
            <TableCell className="px-4 py-5 text-xs tabular-nums">
              {formatCurrency(safeNumber(log.actual_cost))}
            </TableCell>
            <TableCell className="px-4 py-5 text-xs text-muted-foreground tabular-nums">
              {formatDuration(log.duration_ms)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function EmptyState({ text }: { text: string }) {
  return <div className="py-14 text-center text-xs text-muted-foreground">{text}</div>
}

function getPresetRange(preset: RangePreset): DateRange {
  const today = new Date()
  const end = toLocalDateString(today)

  if (preset === "24h") {
    return { start_date: end, end_date: end }
  }

  if (preset === "all") {
    return {
      start_date: ALL_USAGE_START_DATE,
      end_date: end,
    }
  }

  return {
    start_date: toLocalDateString(addDays(today, preset === "7d" ? -6 : -29)),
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
  const hourlyMatch = value.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/)
  if (hourlyMatch) {
    return hourlyMatch[1]
  }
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
