import { useId } from "react"
import { MEMORY_KIND_DEFINITIONS } from "@/lib/memory-kind"
import type { MemoryItem } from "@/types/memory"

interface MemoryKindFieldProps {
  kind: MemoryItem["kind"]
  onChange: (kind: MemoryItem["kind"]) => void
  label?: string
}

export function MemoryKindField({
  kind,
  onChange,
  label = "记忆类型",
}: MemoryKindFieldProps) {
  const radioGroupName = useId()

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {MEMORY_KIND_DEFINITIONS.map((definition) => {
          const selected = definition.key === kind

          return (
            <label
              key={definition.key}
              className={`cursor-pointer rounded-lg border px-3 py-2 transition-colors ${
                selected
                  ? "border-primary bg-muted"
                  : "border-border bg-background hover:border-primary/40 hover:bg-surface-hover"
              }`}
            >
              <input
                type="radio"
                name={radioGroupName}
                value={definition.key}
                checked={selected}
                onChange={() => onChange(definition.key)}
                className="sr-only"
              />
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border transition-colors ${
                    selected
                      ? "border-primary bg-primary"
                      : "border-muted-foreground/40 bg-background"
                  }`}
                />
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{definition.label}</div>
                  <div className="text-sm text-muted-foreground">{definition.description}</div>
                </div>
              </div>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
