import type { ReactNode } from "react"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { LlmConfig } from "@/stores/app-store"
import {
  getModelLabel,
  getProvider,
  normalizeModel,
  PROVIDERS,
  type ProviderId,
} from "@/lib/zhenguo-models"

interface LlmModelSelectorProps {
  className?: string
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
  showThinkingToggle?: boolean
}

export function LlmModelSelector({
  className,
  config,
  onChange,
  showThinkingToggle = true,
}: LlmModelSelectorProps) {
  const provider = getProvider(config.selectedProvider)
  const selectedModel = normalizeModel(config.selectedProvider, config.selectedModel)

  function handleProviderChange(value: string | null) {
    if (!value) return

    const nextProvider = getProvider(value as ProviderId)
    onChange({
      ...config,
      selectedProvider: nextProvider.id,
      selectedModel: nextProvider.defaultModel,
    })
  }

  function handleModelChange(value: string | null) {
    if (!value) return

    onChange({
      ...config,
      selectedModel: value,
    })
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-2 text-xs", className)}>
      <TechSelect
        ariaLabel="选择模型提供商"
        value={config.selectedProvider}
        valueLabel={provider.label}
        onValueChange={handleProviderChange}
      >
        {PROVIDERS.map((item) => (
          <TechSelectItem
            key={item.id}
            value={item.id}
            selected={item.id === config.selectedProvider}
          >
            {item.label}
          </TechSelectItem>
        ))}
      </TechSelect>

      <TechSelect
        ariaLabel="选择模型"
        value={selectedModel}
        valueLabel={getModelLabel(config.selectedProvider, selectedModel)}
        onValueChange={handleModelChange}
      >
        {provider.models.map((model) => (
          <TechSelectItem
            key={model.id}
            value={model.id}
            selected={model.id === selectedModel}
          >
            {model.label}
          </TechSelectItem>
        ))}
      </TechSelect>

      {showThinkingToggle && (
        <div className="ml-auto flex h-8 items-center gap-2 rounded-md bg-background px-2">
          <span className="whitespace-nowrap font-mono text-[11px] uppercase text-muted-foreground">
            Thinking
          </span>
          <Switch
            checked={config.thinkingEnabled}
            onCheckedChange={(checked) =>
              onChange({
                ...config,
                thinkingEnabled: checked,
              })
            }
            aria-label="切换深度思考"
          />
        </div>
      )}
    </div>
  )
}

interface TechSelectProps {
  ariaLabel: string
  children: ReactNode
  onValueChange: (value: string | null) => void
  value: string
  valueLabel: string
}

function TechSelect({ ariaLabel, children, onValueChange, value, valueLabel }: TechSelectProps) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger
        aria-label={ariaLabel}
        className="h-8 w-fit min-w-0 justify-start gap-1 border-0 bg-transparent px-1.5 font-mono text-[12px] shadow-none hover:bg-accent focus-visible:ring-ring"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
        <SelectValue className="text-foreground">{() => valueLabel}</SelectValue>
      </SelectTrigger>
      <SelectContent className="bg-background">
        {children}
      </SelectContent>
    </Select>
  )
}

interface TechSelectItemProps {
  children: ReactNode
  selected: boolean
  value: string
}

function TechSelectItem({ children, selected, value }: TechSelectItemProps) {
  return (
    <SelectItem
      value={value}
      className="font-mono text-xs data-[highlighted]:bg-muted data-[highlighted]:text-foreground"
    >
      <span className="inline-flex items-center gap-2">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            selected ? "bg-emerald-500" : "bg-transparent",
          )}
          aria-hidden="true"
        />
        <span>{children}</span>
      </span>
    </SelectItem>
  )
}
