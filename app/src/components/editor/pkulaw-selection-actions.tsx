import { useEffect, useRef, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { Link2, Loader2, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import type {
  PkulawDocumentAction,
  PkulawMarkdownSelection,
} from "@/lib/pkulaw-document-actions"

interface FloatingSelectionState {
  selection: PkulawMarkdownSelection
  top: number
  left: number
}

const DEFAULT_SELECTION_ACTIONS: readonly PkulawDocumentAction[] = [
  "verify_provisions",
  "get_linked_content",
]

export function readPkulawSelectionWithin(
  container: HTMLElement | null,
): PkulawMarkdownSelection | null {
  if (!container) return null
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const anchor = selection.anchorNode
  const focus = selection.focusNode
  const text = selection.toString()
  if (!anchor || !focus || !text.trim()) return null
  if (!container.contains(anchor) || !container.contains(focus)) return null
  return { text }
}

export function PkulawSelectionActions({
  containerRef,
  enabled,
  disabled = false,
  runningAction,
  actions = DEFAULT_SELECTION_ACTIONS,
  onRun,
}: {
  containerRef: RefObject<HTMLElement | null>
  enabled: boolean
  disabled?: boolean
  runningAction: PkulawDocumentAction | null
  actions?: readonly PkulawDocumentAction[]
  onRun: (
    action: PkulawDocumentAction,
    selection: PkulawMarkdownSelection,
  ) => void | Promise<void>
}) {
  const [floating, setFloating] = useState<FloatingSelectionState | null>(null)
  const onRunRef = useRef(onRun)
  onRunRef.current = onRun

  useEffect(() => {
    if (!enabled) {
      setFloating(null)
      return
    }

    const container = containerRef.current
    let animationFrame = 0
    const update = () => {
      const selection = readPkulawSelectionWithin(container)
      const domSelection = window.getSelection()
      if (!container || !selection || !domSelection || domSelection.rangeCount === 0) {
        setFloating(null)
        return
      }
      const rect = domSelection.getRangeAt(0).getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        setFloating(null)
        return
      }
      const toolbarHeight = 36
      const top = rect.top > toolbarHeight + 8
        ? rect.top - toolbarHeight - 8
        : rect.bottom + 8
      setFloating({
        selection,
        top,
        left: Math.max(96, Math.min(window.innerWidth - 96, rect.left + rect.width / 2)),
      })
    }
    const scheduleUpdate = () => {
      window.cancelAnimationFrame(animationFrame)
      animationFrame = window.requestAnimationFrame(update)
    }

    document.addEventListener("selectionchange", scheduleUpdate)
    document.addEventListener("scroll", scheduleUpdate, true)
    window.addEventListener("resize", scheduleUpdate)
    scheduleUpdate()
    return () => {
      window.cancelAnimationFrame(animationFrame)
      document.removeEventListener("selectionchange", scheduleUpdate)
      document.removeEventListener("scroll", scheduleUpdate, true)
      window.removeEventListener("resize", scheduleUpdate)
    }
  }, [containerRef, enabled])

  if (!floating) return null

  const run = (action: PkulawDocumentAction) => {
    const selection = floating.selection
    setFloating(null)
    void onRunRef.current(action, selection)
  }

  return createPortal(
    <div
      className="fixed z-[95] flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      style={{ top: floating.top, left: floating.left }}
      role="toolbar"
      aria-label="北大法宝选区操作"
    >
      {actions.includes("verify_provisions") ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 rounded-full px-2.5 text-xs font-normal"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run("verify_provisions")}
        >
          {runningAction === "verify_provisions"
            ? <Loader2 className="size-3.5 animate-spin" />
            : <ShieldCheck className="size-3.5" />}
          法条校验
        </Button>
      ) : null}
      {actions.includes("get_linked_content") ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 rounded-full px-2.5 text-xs font-normal"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run("get_linked_content")}
        >
          {runningAction === "get_linked_content"
            ? <Loader2 className="size-3.5 animate-spin" />
            : <Link2 className="size-3.5" />}
          生成链接
        </Button>
      ) : null}
    </div>,
    document.body,
  )
}
