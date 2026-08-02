import { useEffect, useMemo, useRef, useState } from "react"
import {
  ChevronDown,
  FilePenLine,
  Loader2,
  NotebookPen,
  RotateCcw,
  Save,
  Search,
  TriangleAlert,
  X,
} from "lucide-react"
import { SaveAssistantMessageDialog } from "@/components/chat/save-assistant-message-dialog"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
} from "@/components/ui/combobox"
import { DatePicker } from "@/components/ui/date-picker"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { PkulawResultList } from "@/components/pkulaw/pkulaw-result-list"
import { listDirectory } from "@/commands/fs"
import type { PkulawMcpToolName } from "@/commands/pkulaw-mcp"
import { invokePkulawTool } from "@/lib/pkulaw-mcp-client"
import type {
  GetArticleArguments,
  GetCaseListArguments,
  GetLawItemContentArguments,
  GetLawListArguments,
  PkulawNormalizedResult,
  PkulawResultItem,
} from "@/lib/pkulaw-mcp-types"
import { formatPkulawResultMarkdown, normalizePkulawResult } from "@/lib/pkulaw-result"
import type { SaveTarget } from "@/lib/save-target"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"

type DirectSearchTool =
  | "get_law_list"
  | "get_article"
  | "get_case_list"
  | "get_law_item_content"

type LegalSearchMainTab = "law" | "case" | "article"
type LegalSearchLawMode = "fuzzy" | "exact"

const TOP_TAB_TRIGGER_CLASS =
  "z-10 h-7 flex-none rounded-full px-3 text-xs data-active:bg-transparent data-active:shadow-none"

interface RequestState {
  loading: boolean
  error: string | null
  result: PkulawNormalizedResult | null
  submittedLabel: string | null
}

interface ResultSaveDialogState {
  target: SaveTarget
  content: string
  defaultFilename: string
  sourceLabel: string
}

const EMPTY_REQUEST_STATE: RequestState = {
  loading: false,
  error: null,
  result: null,
  submittedLabel: null,
}

function Field({
  label,
  optional = true,
  hint,
  children,
}: {
  label: string
  optional?: boolean
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <Label className="text-xs font-medium">{label}</Label>
        <span className="text-[10px] text-muted-foreground">{optional ? "可选" : "必填"}</span>
      </div>
      {children}
      {hint ? <p className="text-[10px] leading-4 text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

function MultiValueField({
  label,
  values,
  suggestions,
  placeholder,
  onChange,
}: {
  label: string
  values: string[]
  suggestions: string[]
  placeholder: string
  onChange: (values: string[]) => void
}) {
  const items = [...new Set([...suggestions, ...values])]

  return (
    <Field label={label}>
      <Combobox
        items={items}
        multiple
        value={values}
        onValueChange={(nextValues) => onChange(nextValues as string[])}
      >
        <ComboboxChips>
          <ComboboxValue>
            {values.map((value) => <ComboboxChip key={value}>{value}</ComboboxChip>)}
          </ComboboxValue>
          <ComboboxChipsInput placeholder={placeholder} aria-label={label} />
        </ComboboxChips>
        <ComboboxContent>
          <ComboboxEmpty>没有匹配选项</ComboboxEmpty>
          <ComboboxList>
            {(item: string) => <ComboboxItem key={item} value={item}>{item}</ComboboxItem>}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  )
}

function ClearableInput({
  value,
  onValueChange,
  clearLabel,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "onChange" | "value"> & {
  value: string | number
  onValueChange: (value: string) => void
  clearLabel: string
}) {
  const hasValue = String(value).length > 0

  return (
    <InputGroup className={cn("h-9 bg-white dark:bg-card", className)}>
      <InputGroupInput
        {...props}
        value={value}
        className="text-xs placeholder:text-[11px] md:text-xs"
        onChange={(event) => onValueChange(event.target.value)}
      />
      {hasValue ? (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={clearLabel}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onValueChange("")}
          >
            <X className="size-3.5" aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )
}

function parseDateValue(value: string | undefined) {
  if (!value) return undefined
  const [year, month, day] = value.split("-").map(Number)
  if (!year || !month || !day) return undefined
  const date = new Date(year, month - 1, day)
  return Number.isNaN(date.getTime()) ? undefined : date
}

function formatDateValue(value: Date | undefined) {
  if (!value) return undefined
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, "0")
  const day = String(value.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function compactKeywordDate(value: string) {
  if (!value) return undefined
  const [year, month, day] = value.split("-")
  return year && month && day
    ? `${Number(year)}.${Number(month)}.${Number(day)}`
    : value
}

function optionalText(value: string) {
  const trimmed = value.trim()
  return trimmed || undefined
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

interface FormProps<T> {
  value: T
  onChange: (value: T) => void
  onSubmit: () => void
  onReset: () => void
  loading: boolean
}

const EMPTY_LAW_LIST: GetLawListArguments = { lawInput: {} }

function LawListForm({ value, onChange, onSubmit, onReset, loading }: FormProps<GetLawListArguments>) {
  const input = value.lawInput
  const canSubmit = Boolean(input.Title?.trim() || input.Fulltext?.trim())
  const update = (patch: Partial<GetLawListArguments["lawInput"]>) => {
    onChange({ lawInput: { ...input, ...patch } })
  }
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
      <Field label="标题关键词" hint="标题与正文关键词至少填写一个。">
        <ClearableInput value={input.Title ?? ""} onValueChange={(Title) => update({ Title })} clearLabel="清空标题关键词" placeholder="例如：数据安全" />
      </Field>
      <Field label="正文关键词" hint="标题与正文关键词至少填写一个。">
        <Textarea value={input.Fulltext ?? ""} onChange={(event) => update({ Fulltext: event.target.value })} placeholder="例如：个人信息保护" rows={3} className="bg-white text-xs placeholder:text-[11px] md:text-xs dark:bg-card" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="开始施行日期">
          <DatePicker value={parseDateValue(input.StartImplementDate)} onValueChange={(date) => update({ StartImplementDate: formatDateValue(date) })} placeholder="选择开始日期" aria-label="开始施行日期" />
        </Field>
        <Field label="结束施行日期">
          <DatePicker value={parseDateValue(input.EndImplementDate)} onValueChange={(date) => update({ EndImplementDate: formatDateValue(date) })} placeholder="选择结束日期" aria-label="结束施行日期" />
        </Field>
      </div>
      <MultiValueField label="时效性" values={input.Timeliness ?? []} suggestions={["现行有效", "尚未施行", "已被修改", "废止或失效"]} placeholder="选择时效性" onChange={(Timeliness) => update({ Timeliness })} />
      <MultiValueField label="效力位阶" values={input.Effectiveness ?? []} suggestions={["法律", "行政法规", "司法解释", "部门规章"]} placeholder="选择效力位阶" onChange={(Effectiveness) => update({ Effectiveness })} />
      <FormActions canSubmit={canSubmit} loading={loading} onReset={onReset} />
    </form>
  )
}

const EMPTY_ARTICLE: GetArticleArguments = { title: "", number: "" }

function ArticleForm({ value, onChange, onSubmit, onReset, loading }: FormProps<GetArticleArguments>) {
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
      <Field label="法规名称" optional={false}>
        <ClearableInput value={value.title} onValueChange={(title) => onChange({ ...value, title })} clearLabel="清空法规名称" placeholder="例如：民法典" />
      </Field>
      <Field label="中文条号" optional={false} hint="该工具使用中文条号，例如“第二条”“第五百七十七条”。">
        <ClearableInput value={value.number} onValueChange={(number) => onChange({ ...value, number })} clearLabel="清空中文条号" placeholder="例如：第二条" />
      </Field>
      <FormActions canSubmit={Boolean(value.title.trim() && value.number.trim())} loading={loading} onReset={onReset} />
    </form>
  )
}

const EMPTY_CASE_LIST: GetCaseListArguments = { caseInput: {} }

function CaseListForm({ value, onChange, onSubmit, onReset, loading }: FormProps<GetCaseListArguments>) {
  const input = value.caseInput
  const canSubmit = Boolean(input.Title?.trim() || input.Fulltext?.trim())
  const update = (patch: Partial<GetCaseListArguments["caseInput"]>) => {
    onChange({ caseInput: { ...input, ...patch } })
  }
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
      <Field label="案件标题关键词" hint="标题与正文关键词至少填写一个。">
        <ClearableInput value={input.Title ?? ""} onValueChange={(Title) => update({ Title })} clearLabel="清空案件标题关键词" placeholder="例如：房屋租赁合同纠纷" />
      </Field>
      <Field label="判决书正文关键词" hint="标题与正文关键词至少填写一个。">
        <Textarea value={input.Fulltext ?? ""} onChange={(event) => update({ Fulltext: event.target.value })} placeholder="例如：押金返还" rows={3} className="bg-white text-xs placeholder:text-[11px] md:text-xs dark:bg-card" />
      </Field>
      <MultiValueField label="参照级别" values={input.CaseGrade ?? []} suggestions={["指导性案例", "参考案例", "公报案例", "普通案例"]} placeholder="选择参照级别" onChange={(CaseGrade) => update({ CaseGrade })} />
      <Field label="案件类型名称">
        <ClearableInput value={input.CaseClassName ?? ""} onValueChange={(CaseClassName) => update({ CaseClassName })} clearLabel="清空案件类型名称" placeholder="例如：民事一审、首次执行" />
      </Field>
      <MultiValueField label="文书类型" values={input.DocumentAttr ?? []} suggestions={["判决书", "裁定书", "调解书", "决定书"]} placeholder="选择文书类型" onChange={(DocumentAttr) => update({ DocumentAttr })} />
      <Field label="终审法院">
        <ClearableInput value={input.Court ?? ""} onValueChange={(Court) => update({ Court })} clearLabel="清空终审法院" placeholder="例如：最高人民法院" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="开始审结日期">
          <DatePicker value={parseDateValue(input.StartLastInstanceDate)} onValueChange={(date) => update({ StartLastInstanceDate: formatDateValue(date) })} placeholder="选择开始日期" aria-label="开始审结日期" />
        </Field>
        <Field label="结束审结日期">
          <DatePicker value={parseDateValue(input.EndLastInstanceDate)} onValueChange={(date) => update({ EndLastInstanceDate: formatDateValue(date) })} placeholder="选择结束日期" aria-label="结束审结日期" />
        </Field>
      </div>
      <FormActions canSubmit={canSubmit} loading={loading} onReset={onReset} />
    </form>
  )
}

const EMPTY_LAW_ITEM: GetLawItemContentArguments = { title: "", tiao_num: 0 }

function LawItemForm({ value, onChange, onSubmit, onReset, loading }: FormProps<GetLawItemContentArguments>) {
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
      <Field label="法规名称" optional={false}>
        <ClearableInput value={value.title} onValueChange={(title) => onChange({ ...value, title })} clearLabel="清空法规名称" placeholder="例如：民法典" />
      </Field>
      <Field label="阿拉伯数字条号" optional={false} hint="仅填写数字，例如 2、264、1077；不要填写“第一千零七十七条”。">
        <ClearableInput type="number" min={1} step={1} value={value.tiao_num || ""} onValueChange={(number) => onChange({ ...value, tiao_num: Number.parseInt(number, 10) || 0 })} clearLabel="清空阿拉伯数字条号" placeholder="例如：1077" />
      </Field>
      <FormActions canSubmit={Boolean(value.title.trim() && Number.isInteger(value.tiao_num) && value.tiao_num > 0)} loading={loading} onReset={onReset} />
    </form>
  )
}

function FormActions({ canSubmit, loading, onReset }: { canSubmit: boolean; loading: boolean; onReset: () => void }) {
  return (
    <div className="flex items-center justify-end gap-2 border-t border-[var(--skill-border)] pt-4">
      <Button type="button" variant="outline" size="sm" className="rounded-full bg-transparent text-xs font-normal" disabled={loading} onClick={onReset}>
        <RotateCcw className="size-3.5" />
        重置
      </Button>
      <Button
        type="submit"
        size="sm"
        className="rounded-full text-xs font-normal"
        disabled={!canSubmit || loading}
        onClick={(event) => event.currentTarget.blur()}
      >
        {loading ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
        {loading ? "检索中" : "开始检索"}
      </Button>
    </div>
  )
}

export function LegalSearchPanel({ compact }: { compact: boolean }) {
  const [mainTab, setMainTab] = useState<LegalSearchMainTab>("law")
  const [lawMode, setLawMode] = useState<LegalSearchLawMode>("fuzzy")
  const [lawList, setLawList] = useState<GetLawListArguments>(EMPTY_LAW_LIST)
  const [article, setArticle] = useState<GetArticleArguments>(EMPTY_ARTICLE)
  const [caseList, setCaseList] = useState<GetCaseListArguments>(EMPTY_CASE_LIST)
  const [lawItem, setLawItem] = useState<GetLawItemContentArguments>(EMPTY_LAW_ITEM)
  const [saveDialog, setSaveDialog] = useState<ResultSaveDialogState | null>(null)
  const [requests, setRequests] = useState<Record<DirectSearchTool, RequestState>>({
    get_law_list: { ...EMPTY_REQUEST_STATE },
    get_article: { ...EMPTY_REQUEST_STATE },
    get_case_list: { ...EMPTY_REQUEST_STATE },
    get_law_item_content: { ...EMPTY_REQUEST_STATE },
  })
  const abortControllers = useRef<Partial<Record<DirectSearchTool, AbortController>>>({})
  const currentCase = useAppStore((state) => state.currentCase)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const setSettingsSection = useAppStore((state) => state.setSettingsSection)
  const setSettingsDialogOpen = useAppStore((state) => state.setSettingsDialogOpen)

  const activeTool: DirectSearchTool = mainTab === "case"
    ? "get_case_list"
    : mainTab === "article"
      ? "get_law_item_content"
      : lawMode === "exact" ? "get_article" : "get_law_list"
  const activeRequest = requests[activeTool]

  const resultCount = activeRequest.result?.total
    ?? activeRequest.result?.items.length
    ?? 0
  const resultCountLabel = activeRequest.result
    ? `${resultCount} 条`
    : activeRequest.loading ? "检索中" : "等待检索"
  const loadedResultCount = activeRequest.result?.items.length ?? 0
  const hasUnloadedResults = resultCount > loadedResultCount
  const canSaveResults = Boolean(
    currentCase
    && activeRequest.result
    && !activeRequest.loading
    && (activeRequest.result.items.length > 0 || activeRequest.result.rawFallback),
  )

  useEffect(() => () => {
    for (const controller of Object.values(abortControllers.current)) {
      controller?.abort()
    }
  }, [])

  function openPkulawSettings() {
    setSettingsSection("pkulaw")
    setSettingsDialogOpen(true)
  }

  function openResultSave(target: SaveTarget, item?: PkulawResultItem) {
    if (!currentCase || !activeRequest.result) return
    const result = item
      ? {
          ...activeRequest.result,
          items: [item],
          total: 1,
          rawFallback: undefined,
        }
      : activeRequest.result
    const queryLabel = item?.title ?? activeRequest.submittedLabel
    setSaveDialog({
      target,
      content: formatPkulawResultMarkdown({ result, queryLabel }),
      defaultFilename: item
        ? `北大法宝-${item.title}`
        : `北大法宝检索-${activeRequest.submittedLabel || activeTool}`,
      sourceLabel: item ? "本条检索结果" : "全部检索结果",
    })
  }

  async function refreshCaseTreeAfterSave() {
    if (!currentCase) return
    try {
      setFileTree(await listDirectory(currentCase.path))
      bumpDataVersion()
    } catch {
      // The file is already saved; a later case refresh can recover the tree view.
    }
  }

  async function runSearch<T extends DirectSearchTool>(
    tool: T,
    args: T extends "get_law_list" ? GetLawListArguments
      : T extends "get_article" ? GetArticleArguments
        : T extends "get_case_list" ? GetCaseListArguments
          : GetLawItemContentArguments,
    submittedLabel: string,
  ) {
    abortControllers.current[tool]?.abort()
    const controller = new AbortController()
    abortControllers.current[tool] = controller
    setRequests((current) => ({
      ...current,
      [tool]: { ...current[tool], loading: true, error: null, submittedLabel },
    }))
    try {
      const result = await invokePkulawTool(
        tool,
        args as never,
        { signal: controller.signal },
      )
      if (abortControllers.current[tool] !== controller) return
      setRequests((current) => ({
        ...current,
        [tool]: {
          loading: false,
          error: null,
          submittedLabel,
          result: normalizePkulawResult(tool as PkulawMcpToolName, result),
        },
      }))
    } catch (error) {
      if (abortControllers.current[tool] !== controller || controller.signal.aborted) return
      setRequests((current) => ({
        ...current,
        [tool]: {
          ...current[tool],
          loading: false,
          error: formatError(error),
          submittedLabel,
        },
      }))
    }
  }

  function cancelSearch(tool: DirectSearchTool) {
    abortControllers.current[tool]?.abort()
    delete abortControllers.current[tool]
    setRequests((current) => ({
      ...current,
      [tool]: { ...current[tool], loading: false },
    }))
  }

  const controls = useMemo(() => {
    if (activeTool === "get_law_list") {
      return (
        <LawListForm
          value={lawList}
          onChange={setLawList}
          loading={activeRequest.loading}
          onReset={() => setLawList(EMPTY_LAW_LIST)}
          onSubmit={() => {
            const input = lawList.lawInput
            const args: GetLawListArguments = {
              lawInput: {
                Title: optionalText(input.Title ?? ""),
                Fulltext: optionalText(input.Fulltext ?? ""),
                StartImplementDate: compactKeywordDate(input.StartImplementDate ?? ""),
                EndImplementDate: compactKeywordDate(input.EndImplementDate ?? ""),
                Timeliness: input.Timeliness?.length ? input.Timeliness : undefined,
                Effectiveness: input.Effectiveness?.length ? input.Effectiveness : undefined,
              },
            }
            void runSearch("get_law_list", args, input.Title?.trim() || input.Fulltext?.trim() || "法规关键词")
          }}
        />
      )
    }
    if (activeTool === "get_article") {
      return <ArticleForm value={article} onChange={setArticle} loading={activeRequest.loading} onReset={() => setArticle(EMPTY_ARTICLE)} onSubmit={() => void runSearch("get_article", { title: article.title.trim(), number: article.number.trim() }, `${article.title.trim()} ${article.number.trim()}`)} />
    }
    if (activeTool === "get_case_list") {
      return (
        <CaseListForm
          value={caseList}
          onChange={setCaseList}
          loading={activeRequest.loading}
          onReset={() => setCaseList(EMPTY_CASE_LIST)}
          onSubmit={() => {
            const input = caseList.caseInput
            const args: GetCaseListArguments = {
              caseInput: {
                Title: optionalText(input.Title ?? ""),
                Fulltext: optionalText(input.Fulltext ?? ""),
                CaseGrade: input.CaseGrade?.length ? input.CaseGrade : undefined,
                CaseClassName: optionalText(input.CaseClassName ?? ""),
                DocumentAttr: input.DocumentAttr?.length ? input.DocumentAttr : undefined,
                Court: optionalText(input.Court ?? ""),
                StartLastInstanceDate: compactKeywordDate(input.StartLastInstanceDate ?? ""),
                EndLastInstanceDate: compactKeywordDate(input.EndLastInstanceDate ?? ""),
              },
            }
            void runSearch("get_case_list", args, input.Title?.trim() || input.Fulltext?.trim() || "案例关键词")
          }}
        />
      )
    }
    return <LawItemForm value={lawItem} onChange={setLawItem} loading={activeRequest.loading} onReset={() => setLawItem(EMPTY_LAW_ITEM)} onSubmit={() => void runSearch("get_law_item_content", { title: lawItem.title.trim(), tiao_num: lawItem.tiao_num }, `${lawItem.title.trim()} 第${lawItem.tiao_num}条`)} />
  }, [activeRequest.loading, activeTool, article, caseList, lawItem, lawList])

  return (
    <div className="skills-reference-surface flex h-full min-h-0 flex-col overflow-hidden bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
      <header className="sticky top-0 z-20 w-full shrink-0 overflow-x-auto border-b border-[#EEEEEA] bg-[var(--skill-canvas)]">
        <div className="flex h-10 min-w-max items-center gap-4 px-2 sm:min-w-full">
          <Tabs
            value={mainTab}
            onValueChange={(value) => value && setMainTab(value as LegalSearchMainTab)}
            className="flex-none gap-0"
          >
            <TabsList
              className="relative h-9 rounded-full bg-[var(--skill-muted)] p-1"
              aria-label="法律检索分类"
            >
              <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              <TabsTrigger value="law" className={TOP_TAB_TRIGGER_CLASS}>法律法规</TabsTrigger>
              <TabsTrigger value="case" className={TOP_TAB_TRIGGER_CLASS}>司法案例</TabsTrigger>
              <TabsTrigger value="article" className={TOP_TAB_TRIGGER_CLASS}>法条</TabsTrigger>
            </TabsList>
          </Tabs>

          {mainTab === "law" ? (
            <Tabs
              value={lawMode}
              onValueChange={(value) => value && setLawMode(value as LegalSearchLawMode)}
              className="ml-auto flex-none gap-0"
            >
              <TabsList
                className="relative h-9 rounded-full bg-[var(--skill-muted)] p-1"
                aria-label="法律法规检索方式"
              >
                <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
                <TabsTrigger value="fuzzy" className={TOP_TAB_TRIGGER_CLASS}>模糊查找</TabsTrigger>
                <TabsTrigger value="exact" className={TOP_TAB_TRIGGER_CLASS}>精确查找</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
        </div>
      </header>

      <div className="min-h-0 flex-1">
        <ResizablePanelGroup key={compact ? "legal-compact" : "legal-wide"} id="legal-search-layout" orientation={compact ? "vertical" : "horizontal"} resizeTargetMinimumSize={{ fine: 6, coarse: 24 }} className="min-w-0 overflow-hidden">
          <ResizablePanel id="legal-search-controls" defaultSize={compact ? "54%" : 280} minSize={compact ? 240 : 280} maxSize={compact ? "72%" : "48%"} groupResizeBehavior={compact ? undefined : "preserve-pixel-size"} className="min-w-0 overflow-hidden">
            <ScrollArea className="h-full">
              <div className="p-4">{controls}</div>
            </ScrollArea>
          </ResizablePanel>
          <ResizableHandle aria-label={compact ? "调整检索条件栏高度" : "调整检索条件栏宽度"} className={cn("shrink-0 bg-[#EEEEEA]", compact ? "h-px w-full after:h-1.5" : "w-px after:w-1.5")} />
          <ResizablePanel id="legal-search-results" minSize={compact ? 180 : 260} className="min-w-0 overflow-hidden">
            <section className="flex h-full min-h-0 flex-col overflow-hidden">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--skill-border)] px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-1 text-sm font-semibold">
                    <span>检索结果</span>
                    <span className="text-xs font-normal tabular-nums text-muted-foreground">（{resultCountLabel}）</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {activeRequest.submittedLabel ? `“${activeRequest.submittedLabel}”` : "填写条件后执行检索。"}
                    {hasUnloadedResults ? ` · 当前服务返回 ${loadedResultCount} 条` : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      type="button"
                      disabled={!canSaveResults}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--skill-border)] bg-transparent px-2.5 text-[11px] font-medium outline-none transition-colors hover:bg-[var(--skill-muted)] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
                      aria-label={currentCase ? "保存全部检索结果" : "请先打开案件后保存检索结果"}
                    >
                      <Save className="size-3.5" aria-hidden="true" />
                      保存全部
                      <ChevronDown className="size-3" aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-36">
                      <DropdownMenuItem className="text-xs" onClick={() => openResultSave("drafts")}>
                        <FilePenLine className="size-4" aria-hidden="true" />
                        保存到草稿
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-xs" onClick={() => openResultSave("notes")}>
                        <NotebookPen className="size-4" aria-hidden="true" />
                        保存到笔记
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5 sm:px-3">
                {activeRequest.loading ? (
                  <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                    <div className="flex items-center"><Loader2 className="mr-2 size-4 animate-spin" />正在调用北大法宝...</div>
                    <Button type="button" variant="outline" size="sm" className="rounded-full bg-transparent text-xs" onClick={() => cancelSearch(activeTool)}>
                      <X className="size-3.5" />
                      取消检索
                    </Button>
                  </div>
                ) : activeRequest.error ? (
                  <div className="flex gap-3 rounded-[16px] border border-destructive/30 bg-destructive/5 px-4 py-3">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">检索失败</div>
                      <div className="mt-1 break-words text-xs leading-5 text-muted-foreground">{activeRequest.error}</div>
                      {activeRequest.error.includes("Access Token") || activeRequest.error.includes("Token") ? (
                        <Button type="button" variant="outline" size="sm" className="mt-3 rounded-full bg-transparent text-xs" onClick={openPkulawSettings}>前往北大法宝设置</Button>
                      ) : null}
                    </div>
                  </div>
                ) : activeRequest.result ? (
                  <PkulawResultList
                    result={activeRequest.result}
                    onSaveItem={(item, target) => openResultSave(target, item)}
                    saveDisabled={!currentCase}
                  />
                ) : (
                  <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-[18px] border border-dashed border-[var(--skill-border-strong)] px-6 text-center text-sm text-muted-foreground">
                    <Search className="size-5" />
                    检索结果会显示在这里
                  </div>
                )}
              </div>
            </section>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      {currentCase && saveDialog ? (
        <SaveAssistantMessageDialog
          open
          onOpenChange={(open) => {
            if (!open) setSaveDialog(null)
          }}
          content={saveDialog.content}
          target={saveDialog.target}
          defaultFilename={saveDialog.defaultFilename}
          casePath={currentCase.path}
          sourceLabel={saveDialog.sourceLabel}
          onSaved={() => void refreshCaseTreeAfterSave()}
        />
      ) : null}
    </div>
  )
}
