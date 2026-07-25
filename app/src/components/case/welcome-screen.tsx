import { useCallback, useEffect, useRef, useState } from "react"
import {
  AlertCircle,
  ArrowRight,
  BriefcaseBusiness,
  Clock3,
  FolderOpen,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { getRecentCases, removeFromRecentCases } from "@/lib/project-store"
import type { Case } from "@/types/case"
import mainLogoUrl from "../../../logo.png"

interface WelcomeScreenProps {
  onCreateCase: () => void
  onOpenCase: () => void | Promise<void>
  onSelectCase: (targetCase: Case) => void | Promise<void>
}

type OpeningTarget = "directory" | string | null

function getCaseMeta(targetCase: Case): string | null {
  const parts = [targetCase.caseNumber, targetCase.caseType].filter(Boolean)
  return parts.length > 0 ? parts.join(" · ") : null
}

export function WelcomeScreen({
  onCreateCase,
  onOpenCase,
  onSelectCase,
}: WelcomeScreenProps) {
  const [recentCases, setRecentCases] = useState<Case[]>([])
  const [recentCasesLoading, setRecentCasesLoading] = useState(true)
  const [recentCasesError, setRecentCasesError] = useState<string | null>(null)
  const [openingTarget, setOpeningTarget] = useState<OpeningTarget>(null)
  const [removingPath, setRemovingPath] = useState<string | null>(null)
  const recentRequestRef = useRef(0)

  const refreshRecentCases = useCallback(async () => {
    const requestId = ++recentRequestRef.current
    setRecentCasesLoading(true)
    setRecentCasesError(null)

    try {
      const cases = await getRecentCases()
      if (recentRequestRef.current === requestId) {
        setRecentCases(cases)
      }
    } catch (error) {
      if (recentRequestRef.current === requestId) {
        setRecentCasesError(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (recentRequestRef.current === requestId) {
        setRecentCasesLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void refreshRecentCases()
    return () => {
      recentRequestRef.current += 1
    }
  }, [refreshRecentCases])

  async function handleOpenDirectory() {
    if (openingTarget) return
    setOpeningTarget("directory")
    try {
      await onOpenCase()
    } finally {
      setOpeningTarget(null)
    }
  }

  async function handleOpenRecent(targetCase: Case) {
    if (openingTarget || removingPath) return
    setOpeningTarget(targetCase.path)
    try {
      await onSelectCase(targetCase)
    } finally {
      setOpeningTarget(null)
    }
  }

  async function handleRemoveRecent(path: string) {
    if (openingTarget || removingPath) return
    setRemovingPath(path)
    setRecentCasesError(null)
    try {
      await removeFromRecentCases(path)
      setRecentCases((current) => current.filter((targetCase) => targetCase.path !== path))
    } catch (error) {
      setRecentCasesError(error instanceof Error ? error.message : String(error))
    } finally {
      setRemovingPath(null)
    }
  }

  return (
    <ScrollArea
      fadeEdges
      className="h-full min-h-0 bg-app-canvas [--scroll-fade-color:var(--app-canvas)]"
    >
      <main className="relative min-h-full">
        <div className="relative mx-auto flex min-h-full w-full max-w-7xl flex-col px-5 py-5 sm:px-8 sm:py-7 lg:px-12">
        <header className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={mainLogoUrl}
              alt="猫头鹰"
              className="size-10 shrink-0 object-contain"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight">猫头鹰</p>
              <p className="truncate text-xs text-muted-foreground">MAOTOUYING · 法律 AI 工作台</p>
            </div>
          </div>
          <div className="hidden items-center gap-2 rounded-full border border-border/80 bg-transparent px-3 py-1.5 text-xs text-muted-foreground sm:flex">
            <ShieldCheck className="size-3.5 text-emphasis" aria-hidden="true" />
            本地优先
          </div>
        </header>

        <section className="grid flex-1 items-center gap-10 py-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(28rem,1.1fr)] lg:gap-16 lg:py-16">
          <div className="max-w-xl">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-transparent px-3 py-1.5 text-xs font-medium text-foreground">
              <Sparkles className="size-3.5" aria-hidden="true" />
              为法律工作保持清晰、专注和可控
            </div>
            <h1 className="text-3xl leading-[1.2] font-semibold tracking-[-0.03em] sm:text-4xl">
              <span className="block">从一个案件开始，</span>
              <span className="block">把材料与思路放在一起。</span>
            </h1>
            <p className="mt-5 max-w-lg text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7">
              创建新的案件工作区，或打开保存在本机的案件文件夹。猫头鹰会在原位置组织材料、草稿、笔记与导出结果。
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Button
                size="lg"
                className="h-11 justify-between gap-6 px-4 shadow-sm"
                onClick={onCreateCase}
              >
                <span className="flex items-center gap-2">
                  <Plus className="size-4" aria-hidden="true" />
                  新建案件
                </span>
                <ArrowRight className="size-4 opacity-70" aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="lg"
                className="h-11 px-4"
                onClick={() => void handleOpenDirectory()}
                disabled={openingTarget !== null}
              >
                {openingTarget === "directory" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <FolderOpen className="size-4" aria-hidden="true" />
                )}
                打开已有案件
              </Button>
            </div>

            <div className="mt-8 grid gap-3 text-sm text-muted-foreground sm:grid-cols-2">
              <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-card p-3.5">
                <HardDrive className="mt-0.5 size-4 shrink-0 text-emphasis" aria-hidden="true" />
                <p className="leading-5">案件文件保存在你选择的本地目录中。</p>
              </div>
              <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-card p-3.5">
                <BriefcaseBusiness className="mt-0.5 size-4 shrink-0 text-emphasis" aria-hidden="true" />
                <p className="leading-5">材料、证据、草稿、笔记与导出分目录整理。</p>
              </div>
            </div>
          </div>

          <div className="min-w-0 rounded-3xl border border-border/80 bg-card p-3 shadow-sm sm:p-4">
            <div className="flex items-center justify-between gap-4 px-2 pb-3 pt-1">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Clock3 className="size-4 text-emphasis" aria-hidden="true" />
                  最近案件
                </div>
                <p className="mt-1 text-xs text-muted-foreground">继续处理最近在这台设备上打开的工作区</p>
              </div>
              {!recentCasesLoading && (recentCasesError || recentCases.length > 0) ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void refreshRecentCases()}
                  aria-label="刷新最近案件"
                  tooltip="刷新最近案件"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                </Button>
              ) : null}
            </div>

            <div className="min-h-72 overflow-hidden rounded-2xl border border-border/70 bg-secondary">
              {recentCasesLoading ? (
                <div className="flex min-h-72 flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground" role="status">
                  <Loader2 className="size-5 animate-spin text-emphasis" aria-hidden="true" />
                  正在读取最近案件…
                </div>
              ) : recentCasesError ? (
                <div className="flex min-h-72 flex-col items-center justify-center px-6 text-center" role="alert">
                  <div className="flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                    <AlertCircle className="size-5" aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-sm font-medium text-foreground">无法读取最近案件</p>
                  <p className="mt-1 max-w-sm break-words text-xs leading-5 text-muted-foreground">{recentCasesError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-4"
                    onClick={() => void refreshRecentCases()}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    重试
                  </Button>
                </div>
              ) : recentCases.length === 0 ? (
                <div className="flex min-h-72 flex-col items-center justify-center px-6 text-center">
                  <div className="flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                    <BriefcaseBusiness className="size-5" aria-hidden="true" />
                  </div>
                  <p className="mt-4 text-sm font-medium">还没有最近案件</p>
                  <p className="mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
                    新建或打开案件后，它会出现在这里，方便下次继续处理。
                  </p>
                </div>
              ) : (
                <div className="max-h-[25rem] overflow-y-auto p-1.5">
                  {recentCases.map((targetCase) => {
                    const caseMeta = getCaseMeta(targetCase)
                    const isOpening = openingTarget === targetCase.path
                    const isRemoving = removingPath === targetCase.path

                    return (
                      <div
                        key={targetCase.path}
                        className="group flex items-center gap-1 rounded-xl transition-colors hover:bg-surface-hover focus-within:bg-surface-hover"
                      >
                        <Button unstyled
                          variant="ghost"
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-55"
                          onClick={() => void handleOpenRecent(targetCase)}
                          disabled={openingTarget !== null || removingPath !== null}
                          aria-busy={isOpening}
                        >
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-card text-emphasis shadow-xs">
                            {isOpening ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <BriefcaseBusiness className="size-4" aria-hidden="true" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {targetCase.name}
                            </span>
                            {caseMeta ? (
                              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{caseMeta}</span>
                            ) : null}
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground/80" title={targetCase.path}>
                              {targetCase.path}
                            </span>
                          </span>
                          <ArrowRight className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="mr-2 shrink-0 text-muted-foreground opacity-70 hover:bg-destructive/10 hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          onClick={() => void handleRemoveRecent(targetCase.path)}
                          disabled={openingTarget !== null || removingPath !== null}
                          aria-label={`从最近案件中移除 ${targetCase.name}，不会删除本地文件`}
                          tooltip="移除记录（不会删除本地文件）"
                        >
                          {isRemoving ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          )}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </section>

        <footer className="flex flex-col gap-1 border-t border-border/60 pt-4 text-xs leading-5 text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>一个案件就是一个本地文件夹，你始终掌握原始文件。</p>
          <p>猫头鹰 · ZhenGuo.ai</p>
        </footer>
        </div>
      </main>
    </ScrollArea>
  )
}
