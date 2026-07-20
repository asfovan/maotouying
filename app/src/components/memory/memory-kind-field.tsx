import { useId } from "react"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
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
  const id = useId()

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <RadioGroup
        value={kind}
        onValueChange={(value) => onChange(value as MemoryItem["kind"])}
        className="grid gap-2 sm:grid-cols-2"
        aria-label={label}
      >
        {MEMORY_KIND_DEFINITIONS.map((definition) => {
          const selected = definition.key === kind

          return (
            <Label
              key={definition.key}
              htmlFor={`${id}-${definition.key}`}
              className={`cursor-pointer items-start rounded-lg border px-3 py-2 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 ${
                selected
                  ? "border-primary bg-muted"
                  : "border-border bg-background hover:border-primary/40 hover:bg-surface-hover"
              }`}
            >
              <RadioGroupItem
                id={`${id}-${definition.key}`}
                value={definition.key}
                className="mt-0.5"
              />
              <div className="min-w-0">
                <div className="font-medium text-foreground">{definition.label}</div>
                <div className="text-sm font-normal leading-5 text-muted-foreground">
                  {definition.description}
                </div>
              </div>
            </Label>
          )
        })}
      </RadioGroup>
    </fieldset>
  )
}
