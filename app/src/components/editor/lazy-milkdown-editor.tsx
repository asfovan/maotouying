import { Textarea } from "@/components/ui/textarea"
import { useEffect, useState, type ComponentType } from "react"
import type { MilkdownEditorProps } from "@/components/editor/milkdown-editor"

export function LazyMilkdownEditor(props: MilkdownEditorProps) {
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
    return <EditorComponent {...props} />
  }

  if (loadError) {
    return (
      <Textarea
        value={props.initialValue}
        onChange={(event) => props.onChange(event.target.value)}
        disabled={props.disabled}
        className="min-h-[320px] w-full rounded-xl border border-input bg-background px-4 py-3 text-sm outline-none"
      />
    )
  }

  return (
    <div className="flex min-h-[320px] items-center justify-center rounded-xl border bg-background text-sm text-muted-foreground">
      正在加载编辑器...
    </div>
  )
}
