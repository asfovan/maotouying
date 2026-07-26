import { useEffect, useRef, useState } from "react"
import { BrainCircuit, Code2, Eye, FilePenLine, FileText, Loader2, LockKeyhole, RefreshCw, Save, Sparkles, TriangleAlert } from "lucide-react"
import { LazyMilkdownEditor } from "@/components/editor/lazy-milkdown-editor"
import type { MarkdownViewMode } from "@/components/editor/markdown-editor-toolbar"
import type { MilkdownEditorHandle } from "@/components/editor/milkdown-editor"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { estimateTokens } from "@/lib/cjk-token-estimator"
import { notifyMemoryChanged } from "@/lib/memory-events"
import { invalidateMemoryCache } from "@/lib/memory-runtime"
import { EMPTY_MEMORY_REVISION, readMemory, StaleMemoryRevisionError, writeMemory } from "@/lib/memory-store"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { MemoryDocument, MemoryScope, MemoryTarget } from "@/types/memory"

function emptyDocument(scope: MemoryScope): MemoryDocument {
  return { scope, path: "", content: "", revision: EMPTY_MEMORY_REVISION }
}

export function MemoryPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const [scope, setScope] = useState<MemoryScope>("case")
  const [document, setDocument] = useState<MemoryDocument>(() => emptyDocument("case"))
  const [draft, setDraft] = useState("")
  const [viewMode, setViewMode] = useState<MarkdownViewMode>("preview")
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const [externalChanged, setExternalChanged] = useState(false)
  const loadGeneration = useRef(0)
  const activeTargetKey = useRef("")
  const milkdownHandleRef = useRef<MilkdownEditorHandle | null>(null)
  const documentRef = useRef(document)
  const dirtyRef = useRef(false)
  const dirty = draft !== document.content

  documentRef.current = document
  dirtyRef.current = dirty

  const target: MemoryTarget | null = currentCase && (scope === "case" || userId !== null)
    ? scope === "case" ? { scope, casePath: currentCase.path } : { scope, userId: userId! }
    : null

  useEffect(() => {
    const generation = ++loadGeneration.current
    const targetKey = target?.scope === "case"
      ? `case:${target.casePath}`
      : target ? `global:${target.userId}` : `none:${scope}`
    const targetChanged = activeTargetKey.current !== targetKey
    activeTargetKey.current = targetKey
    if (!target) {
      const empty = emptyDocument(scope)
      setDocument(empty)
      setDraft("")
      setExternalChanged(false)
      setLoading(false)
      return
    }
    setLoading(true)
    void readMemory(target).then((next) => {
      if (loadGeneration.current !== generation || activeTargetKey.current !== targetKey) return
      if (!targetChanged && dirtyRef.current && next.revision !== documentRef.current.revision) {
        setExternalChanged(true)
        return
      }
      setDocument(next)
      setDraft(next.content)
      setExternalChanged(false)
    }).catch((error) => showErrorToast(error, { operation: "加载记忆文件" })).finally(() => {
      if (loadGeneration.current === generation) setLoading(false)
    })
  }, [currentCase?.path, dataVersion, reloadVersion, scope, userId])

  if (!currentCase) return null

  function changeScope(next: MemoryScope) {
    if (next === scope) return
    if (dirty) {
      showToast("请先保存或重新加载当前记忆文件。", "warning")
      return
    }
    setScope(next)
  }

  function getLatestDraft() {
    if (viewMode !== "rich") return draft
    const next = milkdownHandleRef.current?.getMarkdown() ?? draft
    if (next !== draft) setDraft(next)
    return next
  }

  function changeViewMode(next: MarkdownViewMode) {
    if (next === viewMode) return
    getLatestDraft()
    setViewMode(next)
  }

  async function save(nextContent = getLatestDraft()) {
    if (!target) return
    setSaving(true)
    try {
      const result = await writeMemory(target, nextContent, document.revision)
      setDocument(result.document)
      setDraft(result.document.content)
      setExternalChanged(false)
      invalidateMemoryCache(scope === "global"
        ? { scope, userId: userId! }
        : { scope, casePath: target.casePath! })
      await notifyMemoryChanged(scope === "global"
        ? { scope, userId: userId!, revision: result.document.revision }
        : { scope, casePath: target.casePath!, revision: result.document.revision })
      bumpDataVersion()
      showToast(scope === "global" ? "全局记忆已保存" : "案件记忆已保存", "success")
    } catch (error) {
      if (error instanceof StaleMemoryRevisionError) setExternalChanged(true)
      showErrorToast(error, { operation: "保存记忆文件" })
    } finally {
      setSaving(false)
    }
  }

  const tokenBudget = scope === "global" ? 600 : 1_000
  const tokenCount = estimateTokens(draft)
  const tokenRatio = Math.min(100, Math.round((tokenCount / tokenBudget) * 100))
  const overBudget = tokenCount > tokenBudget
  const scopeDescription = scope === "global"
    ? "在当前账号的所有案件中生效，适合稳定偏好和工作规则。"
    : "只服务于当前案件，适合持续保留事实、判断、待办和备注。"
  const fileLabel = scope === "global"
    ? `账号 ${userId ?? "—"} · memory.md`
    : ".zhenguo/memory.md"

  return (
    <section className="min-w-0 overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
      <Tabs value={scope} onValueChange={(value) => changeScope(value as MemoryScope)} className="gap-0">
        <header className="flex min-w-0 flex-col gap-4 border-b border-[var(--skill-border)] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <BrainCircuit className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">智能记忆</h2>
                <Badge variant="muted" size="xs">Markdown</Badge>
              </div>
              <p className="mt-1 text-xs text-[var(--skill-muted-foreground)]">用户与 AI 共同维护的案件背景，不替代材料和证据。</p>
            </div>
          </div>
          <TabsList aria-label="记忆作用域" className="relative h-9 rounded-full bg-[var(--skill-muted)] p-1">
            <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
            <TabsTrigger value="case" className="z-10 h-7 flex-none rounded-full px-3 text-xs data-active:bg-transparent data-active:shadow-none">案件记忆</TabsTrigger>
            <TabsTrigger value="global" className="z-10 h-7 flex-none rounded-full px-3 text-xs data-active:bg-transparent data-active:shadow-none">全局记忆</TabsTrigger>
          </TabsList>
        </header>

        <TabsContent value={scope} className="p-4 sm:p-5">
          {scope === "global" && userId === null ? (
            <div className="flex min-h-56 flex-col items-center justify-center rounded-[18px] border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-muted)] px-6 py-8 text-center">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
                <LockKeyhole className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-4 text-sm font-medium">登录后使用全局记忆</h3>
              <p className="mt-1 max-w-sm text-xs leading-5 text-[var(--skill-muted-foreground)]">全局记忆按账号隔离，登录后才会读取和维护对应的 Markdown 文件。</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-3.5 shrink-0 text-[var(--skill-accent)]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold">{scope === "global" ? "账号级背景" : "当前案件背景"}</h3>
                  </div>
                  <p className="mt-1 max-w-2xl text-xs leading-5 text-[var(--skill-muted-foreground)]">{scopeDescription}</p>
                </div>
                <Tabs
                  value={viewMode}
                  onValueChange={(value) => {
                    if (value === "rich" || value === "source" || value === "preview") {
                      changeViewMode(value)
                    }
                  }}
                  className="ml-auto min-w-0 gap-0"
                >
                  <TabsList aria-label="记忆文件视图" className="relative h-8 shrink-0 gap-1.5 rounded-full bg-[#EEEEEA] px-1 py-0.5">
                    <TabsIndicator className="rounded-full bg-white shadow-none" />
                    <Tooltip>
                      <TooltipTrigger
                        render={(
                          <TabsTrigger
                            value="rich"
                            className="z-10 h-6 w-10 flex-none rounded-full px-0 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent"
                            aria-label="富文本编辑"
                          />
                        )}
                      >
                        <FilePenLine className="size-3.5" aria-hidden="true" />
                      </TooltipTrigger>
                      <TooltipContent side="bottom">富文本编辑</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger
                        render={(
                          <TabsTrigger
                            value="source"
                            className="z-10 h-6 w-10 flex-none rounded-full px-0 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent"
                            aria-label="源码编辑"
                          />
                        )}
                      >
                        <Code2 className="size-3.5" aria-hidden="true" />
                      </TooltipTrigger>
                      <TooltipContent side="bottom">源码编辑</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger
                        render={(
                          <TabsTrigger
                            value="preview"
                            className="z-10 h-6 w-10 flex-none rounded-full px-0 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent"
                            aria-label="预览"
                          />
                        )}
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                      </TooltipTrigger>
                      <TooltipContent side="bottom">预览</TooltipContent>
                    </Tooltip>
                  </TabsList>
                </Tabs>
              </div>

              {externalChanged ? (
                <div className="flex items-start gap-3 rounded-[16px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-100">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-medium">记忆文件已经变化</p>
                    <p className="mt-0.5 text-[11px] leading-5 opacity-80">其他窗口或 AI 已写入新内容。请先重新读取，避免覆盖最新版本。</p>
                  </div>
                </div>
              ) : null}

              <div className="overflow-hidden rounded-[18px] border border-[var(--skill-border)] bg-[var(--skill-canvas)]">
                <div className="flex min-w-0 items-center justify-between gap-3 border-b border-[var(--skill-border)] bg-[var(--skill-muted)]/55 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--skill-muted-foreground)]">
                    <FileText className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate font-mono" title={document.path}>{fileLabel}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge variant={dirty ? "warning" : "neutral"} size="xs" className="shrink-0">{dirty ? "未保存" : "已同步"}</Badge>
                    <Tooltip>
                      <TooltipTrigger render={<span className="inline-flex" tabIndex={loading || saving ? 0 : -1} />}>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="rounded-full text-[var(--skill-muted-foreground)]"
                          aria-label="重新读取"
                          disabled={loading || saving}
                          onClick={() => {
                            dirtyRef.current = false
                            milkdownHandleRef.current = null
                            setDraft(document.content)
                            setReloadVersion((value) => value + 1)
                          }}
                        >
                          <RefreshCw className={loading ? "animate-spin" : undefined} aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{loading ? "正在重新读取" : "重新读取"}</TooltipContent>
                    </Tooltip>
                    <Button
                      type="button"
                      size="icon-sm"
                      className="rounded-full bg-[var(--skill-accent)] text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
                      tooltip={saving ? "正在保存" : "保存修改"}
                      tooltipSide="bottom"
                      disabled={!target || !dirty || loading || saving || externalChanged}
                      onClick={() => void save()}
                    >
                      {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
                    </Button>
                  </div>
                </div>

                {loading && !document.path ? (
                  <div className="flex min-h-72 items-center justify-center gap-2 text-xs text-[var(--skill-muted-foreground)]" role="status">
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />正在读取记忆文件…
                  </div>
                ) : viewMode === "rich" ? (
                  <div className="flex h-[22rem] min-h-72 min-w-0 flex-col bg-[#FAF9F5]">
                    <LazyMilkdownEditor
                      key={`${scope}:${document.revision}:${reloadVersion}`}
                      editorKey={`${scope}:${document.path || fileLabel}:${document.revision}:${reloadVersion}`}
                      initialValue={draft}
                      onChange={setDraft}
                      onError={(message) => showToast(message, "warning")}
                      onReady={(handle) => {
                        milkdownHandleRef.current = handle
                      }}
                      disabled={loading || !target}
                      flatWorkspaceSurface
                      fillAvailableSpace
                    />
                  </div>
                ) : viewMode === "preview" ? (
                  <div className="h-[22rem] min-h-72 overflow-auto bg-[#FAF9F5] p-5">
                    <MarkdownContent content={draft} />
                  </div>
                ) : (
                  <Textarea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    disabled={loading || !target}
                    placeholder={scope === "global" ? "# 全局记忆\n\n记录稳定偏好、工作规则和重要用户信息。" : "# 案件记忆\n\n记录当前案件需要持续保留的事实、判断、待办和备注。"}
                    className="h-[22rem] min-h-72 resize-none rounded-none border-0 bg-[#FAF9F5] p-4 font-mono text-sm leading-7 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-[#FAF9F5]"
                    aria-label={scope === "global" ? "全局记忆 Markdown" : "案件记忆 Markdown"}
                  />
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-3 text-[11px] text-[var(--skill-muted-foreground)]">
                    <span>自动注入上下文</span>
                    <span className={overBudget ? "text-amber-700 dark:text-amber-300" : undefined}>{tokenCount.toLocaleString("zh-CN")} / {tokenBudget.toLocaleString("zh-CN")} tokens</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--skill-muted)]">
                    <div className={`h-full rounded-full ${overBudget ? "bg-amber-500" : "bg-[var(--skill-accent)]"}`} style={{ width: `${tokenRatio}%` }} />
                  </div>
                </div>
                <p className="text-[11px] text-[var(--skill-muted-foreground)]">
                  {overBudget ? "超出部分会截断注入，AI 仍可读取全文。" : `revision ${document.revision.slice(0, 10)}`}
                </p>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  )
}
