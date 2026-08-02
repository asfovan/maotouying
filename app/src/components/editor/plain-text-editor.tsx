import { Textarea } from "@/components/ui/textarea"
import type { KeyboardEvent, SyntheticEvent } from "react"
import { cn } from "@/lib/utils"

interface PlainTextEditorProps {
  value: string
  disabled?: boolean
  flatWorkspaceSurface?: boolean
  onChange: (next: string) => void
  onSave: () => void | Promise<void>
  onSelectionChange?: (selection: PlainTextSelection | null) => void
}

export interface PlainTextSelection {
  text: string
  start: number
  end: number
}

export function PlainTextEditor({
  value,
  disabled = false,
  flatWorkspaceSurface = false,
  onChange,
  onSave,
  onSelectionChange,
}: PlainTextEditorProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault()
      void onSave()
    }
  }

  function handleSelectionChange(event: SyntheticEvent<HTMLTextAreaElement>) {
    const textarea = event.currentTarget
    const { selectionStart: start, selectionEnd: end } = textarea
    onSelectionChange?.(end > start
      ? { text: textarea.value.slice(start, end), start, end }
      : null)
  }

  return (
    <Textarea
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={handleKeyDown}
      onSelect={handleSelectionChange}
      className={cn(
        "min-h-0 w-full flex-1 resize-none p-4 font-mono text-sm leading-6 outline-none disabled:cursor-not-allowed disabled:opacity-70",
        flatWorkspaceSurface
          ? "rounded-none border-0 bg-[#FAF9F5] px-6 focus-visible:border-transparent focus-visible:ring-0"
          : "rounded-xl border bg-background focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30",
      )}
      spellCheck={false}
      aria-label="纯文本编辑器"
    />
  )
}
