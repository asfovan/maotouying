import { Textarea } from "@/components/ui/textarea"
import type { KeyboardEvent } from "react"

interface PlainTextEditorProps {
  value: string
  disabled?: boolean
  onChange: (next: string) => void
  onSave: () => void | Promise<void>
}

export function PlainTextEditor({
  value,
  disabled = false,
  onChange,
  onSave,
}: PlainTextEditorProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault()
      void onSave()
    }
  }

  return (
    <Textarea
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={handleKeyDown}
      className="min-h-0 w-full flex-1 resize-none rounded-xl border bg-background p-4 font-mono text-sm leading-6 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-70"
      spellCheck={false}
      aria-label="纯文本编辑器"
    />
  )
}
