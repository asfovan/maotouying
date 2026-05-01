import type { ReactNode } from "react"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { LlmConfig } from "@/stores/app-store"
import {
  getModelLabel,
  getProvider,
  normalizeModel,
  PROVIDERS,
  type ProviderId,
} from "@/lib/zhenguo-models"

interface ChatModelToolbarProps {
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
}

export function ChatModelToolbar({ config, onChange }: ChatModelToolbarProps) {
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
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2 text-xs">
      <TechSelect
        ariaLabel="选择模型提供商"
        value={config.selectedProvider}
        valueLabel={provider.label}
        onValueChange={handleProviderChange}
      >
        {PROVIDERS.map((item) => (
          <TechSelectItem key={item.id} value={item.id}>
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
          <TechSelectItem key={model.id} value={model.id}>
            {model.label}
          </TechSelectItem>
        ))}
      </TechSelect>

      <div className="ml-auto flex h-8 items-center gap-2 rounded-md border bg-background px-2">
        <span className="whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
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
  value: string
}

function TechSelectItem({ children, value }: TechSelectItemProps) {
  return (
    <SelectItem
      value={value}
      className="font-mono text-xs data-[highlighted]:bg-muted data-[highlighted]:text-foreground"
    >
      {children}
    </SelectItem>
  )
}
