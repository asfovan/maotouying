import { Textarea } from "@/components/ui/textarea"
import { useEffect, useState, type ComponentType } from "react"
import type { MilkdownEditorProps } from "@/components/editor/milkdown-editor"

interface LazyMilkdownEditorProps extends MilkdownEditorProps {
  fillAvailableSpace?: boolean
}

export function LazyMilkdownEditor({
  fillAvailableSpace = false,
  ...props
}: LazyMilkdownEditorProps) {
  const [EditorComponent, setEditorComponent] = useState<ComponentType<MilkdownEditorProps> | null>(
    null,
  )
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    void import("@/components/editor/milkdown-editor")
      .then((module) => {
        if (!cancelled) {
          setEditorComponent(() => module.MilkdownEditor)
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : String(error))
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (loadError) {
      props.onError?.(`Milkdown 加载失败，已回退为纯文本编辑：${loadError}`)
    }
  }, [loadError, props.onError])

  if (EditorComponent) {
    return (
      <div className={`skill-workflow-editor min-w-0 ${fillAvailableSpace ? "h-full min-h-0 flex-1" : "h-60"}`}>
        <EditorComponent {...props} />
      </div>
    )
  }

  if (loadError) {
    return (
      <Textarea
        value={props.initialValue}
        onChange={(event) => props.onChange(event.target.value)}
        disabled={props.disabled}
        className={`${fillAvailableSpace ? "h-full min-h-0 flex-1" : "h-60"} w-full rounded-xl border border-input bg-white px-4 py-3 text-sm outline-none dark:bg-white`}
      />
    )
  }

  return (
    <div className={`flex ${fillAvailableSpace ? "h-full min-h-0 flex-1" : "h-60"} items-center justify-center rounded-xl border bg-white text-sm text-muted-foreground dark:bg-white`}>
      正在加载编辑器...
    </div>
  )
}
