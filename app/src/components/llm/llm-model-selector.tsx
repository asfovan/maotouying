import { Button } from "@/components/ui/button"
import { useEffect, useMemo, type ReactNode } from "react"
import { Brain, Globe } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useBalance } from "@/stores/auth-store"
import type { LlmConfig } from "@/stores/app-store"
import { providerSupportsWebSearch } from "@/lib/llm-providers"
import {
  getAvailableProviders,
  getModelLabel,
  getProvider,
  normalizeModel,
  type ProviderId,
} from "@/lib/zhenguo-models"

const NO_PROVIDER_VALUE = "__no_provider__"

interface LlmModelSelectorProps {
  className?: string
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
  showThinkingToggle?: boolean
  showWebSearchToggle?: boolean
  trailingContent?: ReactNode
}

export function LlmModelSelector({
  className,
  config,
  onChange,
  showThinkingToggle = true,
  showWebSearchToggle = true,
  trailingContent,
}: LlmModelSelectorProps) {
  const balance = useBalance()
  const availableProviders = useMemo(
    () => getAvailableProviders(config.apiKeys, balance),
    [config.apiKeys, balance],
  )
  const hasAvailableProviders = availableProviders.length > 0
  const selectedProviderAvailable = availableProviders.some((item) => item.id === config.selectedProvider)
  const provider = selectedProviderAvailable
    ? getProvider(config.selectedProvider)
    : availableProviders[0] ?? getProvider(config.selectedProvider)
  const selectedModel = normalizeModel(
    provider.id,
    provider.id === config.selectedProvider ? config.selectedModel : provider.defaultModel,
  )

  useEffect(() => {
    if (!hasAvailableProviders) {
      return
    }

    if (!selectedProviderAvailable) {
      const nextProvider = availableProviders[0]
      onChange({
        ...config,
        selectedProvider: nextProvider.id,
        selectedModel: nextProvider.defaultModel,
        thinkingLevel: nextProvider.supportsThinking ? config.thinkingLevel : "off",
      })
      return
    }

    if (!provider.supportsThinking && config.thinkingLevel !== "off") {
      onChange({
        ...config,
        thinkingLevel: "off",
      })
    }
  }, [availableProviders, config, hasAvailableProviders, onChange, provider.supportsThinking, selectedProviderAvailable])

  function handleProviderChange(value: string | null) {
    if (!value) return

    const nextProvider = getProvider(value as ProviderId)
    onChange({
      ...config,
      selectedProvider: nextProvider.id,
      selectedModel: nextProvider.defaultModel,
      thinkingLevel: nextProvider.supportsThinking ? config.thinkingLevel : "off",
    })
  }

  function handleModelChange(value: string | null) {
    if (!value) return

    onChange({
      ...config,
      selectedProvider: provider.id,
      selectedModel: value,
    })
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-2 text-xs", className)}>
      <TechSelect
        ariaLabel="选择模型提供商"
        disabled={!hasAvailableProviders}
        value={hasAvailableProviders ? provider.id : NO_PROVIDER_VALUE}
        valueLabel={hasAvailableProviders ? provider.label : "请先配置 API Key"}
        onValueChange={handleProviderChange}
      >
        {hasAvailableProviders
          ? availableProviders.map((item) => (
              <TechSelectItem
                key={item.id}
                value={item.id}
                selected={item.id === provider.id}
              >
                {item.label}
              </TechSelectItem>
            ))
          : (
              <TechSelectItem disabled selected value={NO_PROVIDER_VALUE}>
                请在设置中配置至少一个 Provider 的 API Key
              </TechSelectItem>
            )}
      </TechSelect>

      <TechSelect
        ariaLabel="选择模型"
        disabled={!hasAvailableProviders}
        value={selectedModel}
        valueLabel={hasAvailableProviders ? getModelLabel(provider.id, selectedModel) : "无可用模型"}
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

      {hasAvailableProviders && (showThinkingToggle || showWebSearchToggle) && (
        <div className="inline-flex items-center gap-1">
          {showThinkingToggle && provider.supportsThinking && (
            <ThinkingToggle config={config} onChange={onChange} />
          )}
          {showWebSearchToggle && (
            <WebSearchToggle config={config} provider={provider} onChange={onChange} />
          )}
        </div>
      )}

      {trailingContent}
    </div>
  )
}

interface TechSelectProps {
  ariaLabel: string
  children: ReactNode
  disabled?: boolean
  onValueChange: (value: string | null) => void
  value: string
  valueLabel: string
}

function TechSelect({ ariaLabel, children, disabled, onValueChange, value, valueLabel }: TechSelectProps) {
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger
        aria-label={ariaLabel}
        disabled={disabled}
        className="h-8 w-fit min-w-0 justify-start gap-1 border-0 bg-transparent px-1.5 font-mono text-[12px] shadow-none hover:bg-accent focus-visible:ring-ring"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emphasis" aria-hidden="true" />
        <SelectValue className="text-foreground">{() => valueLabel}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {children}
      </SelectContent>
    </Select>
  )
}

interface TechSelectItemProps {
  children: ReactNode
  disabled?: boolean
  selected: boolean
  value: string
}

function TechSelectItem({ children, disabled, selected, value }: TechSelectItemProps) {
  return (
    <SelectItem
      value={value}
      disabled={disabled}
      className="font-mono text-xs data-[highlighted]:bg-muted data-[highlighted]:text-foreground"
    >
      <span className="inline-flex items-center gap-2">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            selected ? "bg-emphasis" : "bg-transparent",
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
          <Button unstyled
            variant="ghost"
            type="button"
            aria-label={tooltip}
            aria-pressed={active}
            onClick={handleToggle}
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-control-pressed text-foreground hover:bg-control-pressed"
                : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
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

interface WebSearchToggleProps {
  config: LlmConfig
  provider: { id: ProviderId; label: string }
  onChange: (nextConfig: LlmConfig) => void
}

function WebSearchToggle({ config, provider, onChange }: WebSearchToggleProps) {
  const supported = providerSupportsWebSearch(provider.id)
  const active = supported && config.webSearchEnabled

  function handleToggle() {
    if (!supported) return
    onChange({ ...config, webSearchEnabled: !active })
  }

  const tooltip = !supported
    ? `${provider.label} 不支持联网搜索`
    : active
      ? "关闭联网搜索"
      : "开启联网搜索"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button unstyled
            variant="ghost"
            type="button"
            aria-label={tooltip}
            aria-pressed={active}
            disabled={!supported}
            onClick={handleToggle}
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              !supported && "cursor-not-allowed text-muted-foreground/40",
              supported && active && "bg-control-pressed text-foreground hover:bg-control-pressed",
              supported && !active && "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
            )}
          />
        }
      >
        <Globe className="h-3.5 w-3.5" />
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}
