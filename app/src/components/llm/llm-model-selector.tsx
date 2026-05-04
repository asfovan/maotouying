import type { ReactNode } from "react"
import { Brain } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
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
  trailingContent?: ReactNode
}

export function LlmModelSelector({
  className,
  config,
  onChange,
  showThinkingToggle = true,
  trailingContent,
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
        <ThinkingToggle config={config} onChange={onChange} />
      )}

      {trailingContent}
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

interface ThinkingToggleProps {
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
}

function ThinkingToggle({ config, onChange }: ThinkingToggleProps) {
  const active = config.thinkingLevel !== "off"

  function handleToggle() {
    if (active) {
      onChange({ ...config, thinkingLevel: "off" })
      return
    }
    const nextLevel = config.selectedProvider === "openai" ? "xhigh" : "high"
    onChange({ ...config, thinkingLevel: nextLevel })
  }

  const tooltip = active ? "关闭深度思考" : "开启深度思考"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={tooltip}
            aria-pressed={active}
            onClick={handleToggle}
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "text-emerald-500 hover:text-emerald-600"
                : "text-muted-foreground hover:text-foreground",
            )}
          />
        }
      >
        <Brain className="h-3.5 w-3.5" />
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}
