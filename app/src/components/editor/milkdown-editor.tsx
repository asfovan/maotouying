import { useEffect, useMemo, useRef } from "react"
import { Loader2 } from "lucide-react"
import { CrepeBuilder } from "@milkdown/crepe/builder"
import { blockEdit } from "@milkdown/crepe/feature/block-edit"
import { cursor } from "@milkdown/crepe/feature/cursor"
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip"
import { listItem } from "@milkdown/crepe/feature/list-item"
import { placeholder } from "@milkdown/crepe/feature/placeholder"
import { table } from "@milkdown/crepe/feature/table"
import { topBar } from "@milkdown/crepe/feature/top-bar"
import "@milkdown/crepe/theme/common/style.css"
import "@milkdown/crepe/theme/frame.css"
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react"
import { editorViewCtx } from "@milkdown/kit/core"
import { getMarkdown } from "@milkdown/kit/utils"
import { convertHtmlTablesToMarkdown } from "@/lib/html-table-to-markdown"
import { cn } from "@/lib/utils"
import "./milkdown-editor.css"

export interface MilkdownEditorProps {
  editorKey: string
  initialValue: string
  disabled?: boolean
  flatWorkspaceSurface?: boolean
  onChange: (next: string) => void
  onError?: (message: string) => void
  onReady?: (handle: MilkdownEditorHandle | null) => void
}

export interface MilkdownEditorHandle {
  getMarkdown: () => string
  getSelectionMarkdown: () => string | null
}

const TOP_BAR_ITEM_TITLES = [
  "加粗",
  "斜体",
  "删除线",
  "行内代码",
  "无序列表",
  "有序列表",
  "任务列表",
  "插入链接",
  "插入表格",
  "代码块",
  "引用块",
  "分隔线",
] as const

function MilkdownEditorInner({
  editorKey,
  initialValue,
  disabled = false,
  flatWorkspaceSurface = false,
  onChange,
  onError,
  onReady,
}: MilkdownEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const onChangeRef = useRef(onChange)
  const onErrorRef = useRef(onError)
  const onReadyRef = useRef(onReady)
  const reportedErrorRef = useRef(false)
  const crepeRef = useRef<CrepeBuilder | null>(null)
  const mountedMarkdownRef = useRef<string | null>(null)
  const hasForwardedMarkdownChangeRef = useRef(false)
  // 只规范化 Milkdown 的显示初值；原始文件内容仍由父组件持有，打开编辑器
  // 不会触发任何文件写入。用户实际编辑并保存后，保存规范化 Markdown 可接受。
  const displayInitialValue = useMemo(
    () => convertHtmlTablesToMarkdown(initialValue),
    [initialValue],
  )

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    reportedErrorRef.current = false
  }, [editorKey])

  const { get, loading } = useEditor(
    (root) => {
      const crepe = new CrepeBuilder({
        root,
        defaultValue: displayInitialValue,
      })
        .addFeature(cursor)
        .addFeature(listItem)
        .addFeature(linkTooltip)
        .addFeature(blockEdit, {
          textGroup: {
            label: "文本",
            text: {
              label: "正文",
            },
            h1: {
              label: "一级标题",
            },
            h2: {
              label: "二级标题",
            },
            h3: {
              label: "三级标题",
            },
            h4: {
              label: "四级标题",
            },
            h5: {
              label: "五级标题",
            },
            h6: {
              label: "六级标题",
            },
            quote: {
              label: "引用",
            },
            divider: {
              label: "分隔线",
            },
          },
          listGroup: {
            label: "列表",
            bulletList: {
              label: "无序列表",
            },
            orderedList: {
              label: "有序列表",
            },
            taskList: {
              label: "任务列表",
            },
          },
          advancedGroup: {
            label: "高级",
            image: null,
            codeBlock: {
              label: "代码块",
            },
            table: {
              label: "表格",
            },
            math: null,
          },
        })
        .addFeature(placeholder, {
          text: "输入正文，使用 / 插入标题、列表、表格等块",
        })
        .addFeature(table)
        .addFeature(topBar, {
          headingOptions: [
            { label: "正文", level: null },
            { label: "一级标题", level: 1 },
            { label: "二级标题", level: 2 },
            { label: "三级标题", level: 3 },
            { label: "四级标题", level: 4 },
            { label: "五级标题", level: 5 },
            { label: "六级标题", level: 6 },
          ],
        })
      crepeRef.current = crepe

      crepe.on((listener) => {
        listener.mounted(() => {
          mountedMarkdownRef.current = crepe.getMarkdown()
        })
        listener.markdownUpdated((_, markdown) => {
          if (
            !hasForwardedMarkdownChangeRef.current
            && markdown === mountedMarkdownRef.current
          ) {
            return
          }
          hasForwardedMarkdownChangeRef.current = true
          onChangeRef.current(markdown)
        })
      })

      return crepe.setReadonly(disabled)
    },
    [disabled, editorKey],
  )

  useEffect(() => {
    const handle: MilkdownEditorHandle = {
      // 在用户真正编辑前返回父层传入的原文，避免仅打开存量 HTML 整理稿、
      // 切换预览或读取工具状态时被误判为脏文档。首次真实编辑后再返回
      // Milkdown 里的规范化 Markdown，供用户显式保存。
      getMarkdown: () => hasForwardedMarkdownChangeRef.current
        ? (crepeRef.current?.getMarkdown() ?? displayInitialValue)
        : initialValue,
      getSelectionMarkdown: () => {
        const editor = crepeRef.current?.editor
        if (!editor) return null
        const range = editor.action((ctx) => {
          const { from, to, empty } = ctx.get(editorViewCtx).state.selection
          return empty ? null : { from, to }
        })
        return range ? editor.action(getMarkdown(range)) : null
      },
    }

    onReadyRef.current?.(handle)

    return () => {
      onReadyRef.current?.(null)
      crepeRef.current = null
      mountedMarkdownRef.current = null
      hasForwardedMarkdownChangeRef.current = false
    }
  // editorKey 变化时父层会切换文档/重建编辑器；不要把 initialValue 加入依赖，
  // 否则每次输入引发父层 content 更新时都会清空当前 Crepe handle。
  }, [editorKey])

  useEffect(() => {
    if (loading || get()) {
      return
    }

    if (reportedErrorRef.current) {
      return
    }

    reportedErrorRef.current = true
    onErrorRef.current?.("Milkdown 初始化失败，已回退为纯文本编辑。")
  }, [get, loading])

  useEffect(() => {
    const rootElement = containerRef.current
    if (!rootElement) {
      return
    }
    const tooltipRoot = rootElement

    function applyChineseTooltips() {
      const headingButton = tooltipRoot.querySelector<HTMLButtonElement>(".top-bar-heading-button")
      if (headingButton) {
        headingButton.dataset.zhTooltip = "段落与标题"
        headingButton.setAttribute("aria-label", "段落与标题")
      }

      tooltipRoot.querySelectorAll<HTMLButtonElement>(".top-bar-item").forEach((button, index) => {
        const label = TOP_BAR_ITEM_TITLES[index]
        if (!label) {
          return
        }

        button.dataset.zhTooltip = label
        button.setAttribute("aria-label", label)
      })

      tooltipRoot.querySelectorAll<HTMLButtonElement>(".top-bar-heading-option").forEach((button) => {
        const label = button.textContent?.trim()
        if (!label) {
          return
        }

        button.dataset.zhTooltip = label
        button.setAttribute("aria-label", label)
      })
    }

    applyChineseTooltips()

    const observer = new MutationObserver(() => {
      applyChineseTooltips()
    })

    observer.observe(tooltipRoot, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    })

    return () => {
      observer.disconnect()
    }
  }, [editorKey, loading])

  return (
    <div
      ref={containerRef}
      className={cn(
        "zhenguo-milkdown-editor relative",
        flatWorkspaceSurface
          ? "workspace-flat-surface rounded-none border-0 bg-[#FAF9F5]"
          : "rounded-xl border bg-background",
      )}
    >
      {loading ? (
        <div className={cn(
          "absolute inset-0 z-10 flex items-center justify-center gap-2 text-sm text-muted-foreground backdrop-blur-[1px]",
          flatWorkspaceSurface ? "bg-[#FAF9F5]/85" : "bg-background/85",
        )}>
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>正在初始化编辑器...</span>
        </div>
      ) : null}
      <Milkdown />
    </div>
  )
}

export function MilkdownEditor(props: MilkdownEditorProps) {
  return (
    <MilkdownProvider>
      <MilkdownEditorInner {...props} />
    </MilkdownProvider>
  )
}
