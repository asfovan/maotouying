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
import { Label } from "@/components/ui/label"
import { Toggle } from "@/components/ui/toggle"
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
  variant?: "compact" | "settings"
}

export function LlmModelSelector({
  className,
  config,
  onChange,
  showThinkingToggle = true,
  showWebSearchToggle = true,
  trailingContent,
  variant = "compact",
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

  function handleSettingsThinkingToggle(checked: boolean) {
    if (!provider.supportsThinking) return
    onChange({
      ...config,
      thinkingLevel: checked ? (provider.id === "openai" ? "xhigh" : "high") : "off",
    })
  }

  const webSearchSupported = providerSupportsWebSearch(provider.id)
  const thinkingEnabled = provider.supportsThinking && config.thinkingLevel !== "off"
  const webSearchEnabled = webSearchSupported && config.webSearchEnabled

  function handleSettingsWebSearchToggle(checked: boolean) {
    if (!webSearchSupported) return
    onChange({ ...config, webSearchEnabled: checked })
  }

  if (variant === "settings") {
    return (
      <div
        className={cn(
          "space-y-7",
          className,
        )}
      >
        <div className="grid gap-4 sm:grid-cols-[minmax(180px,0.8fr)_minmax(260px,1.2fr)]">
          <div className="space-y-2">
            <Label htmlFor="settings-default-provider" className="text-xs font-normal text-muted-foreground">
              模型供应商
            </Label>
            <Select
              value={hasAvailableProviders ? provider.id : NO_PROVIDER_VALUE}
              onValueChange={handleProviderChange}
              disabled={!hasAvailableProviders}
            >
              <SelectTrigger
                id="settings-default-provider"
                className="h-10 w-full rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none"
              >
                <SelectValue>
                  {() => hasAvailableProviders ? provider.label : "请先配置 API Key"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {hasAvailableProviders
                  ? availableProviders.map((item) => (
                      <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>
                    ))
                  : (
                      <SelectItem disabled value={NO_PROVIDER_VALUE}>请先配置 API Key</SelectItem>
                    )}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="settings-default-model" className="text-xs font-normal text-muted-foreground">
              模型
            </Label>
            <Select
              value={selectedModel}
              onValueChange={handleModelChange}
              disabled={!hasAvailableProviders}
            >
              <SelectTrigger
                id="settings-default-model"
                className="h-10 w-full rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none"
              >
                <SelectValue>
                  {() => hasAvailableProviders ? getModelLabel(provider.id, selectedModel) : "无可用模型"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {provider.models.map((model) => (
                  <SelectItem key={model.id} value={model.id}>{model.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {showThinkingToggle || showWebSearchToggle ? (
          <div className="space-y-3">
            <div>
              <p className="text-xs font-medium text-foreground">模型能力</p>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                按需开启附加能力；不支持的能力会根据当前模型自动停用。
              </p>
            </div>

            <div className="space-y-2" data-settings-capability-list>
              {showThinkingToggle ? (
                <Tooltip>
                  <TooltipTrigger render={<span className="block w-full" />}>
                    <Toggle
                      id="settings-thinking-enabled"
                      data-settings-capability="thinking"
                      aria-label={thinkingEnabled ? "关闭深度思考" : "开启深度思考"}
                      pressed={thinkingEnabled}
                      onPressedChange={handleSettingsThinkingToggle}
                      disabled={!hasAvailableProviders || !provider.supportsThinking}
                      className={cn(
                        "h-auto min-h-16 w-full justify-between gap-4 rounded-[16px] bg-transparent px-4 py-3 text-left font-normal text-[#8E8980] hover:bg-[#EEEEEA] hover:text-[#8E8980] aria-pressed:bg-transparent aria-pressed:text-[#287D46] aria-pressed:hover:bg-[#EEEEEA] aria-pressed:hover:text-[#287D46]",
                        (!hasAvailableProviders || !provider.supportsThinking) && "text-muted-foreground/40",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#EEEEEA]">
                          <Brain className="size-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-medium">深度思考</span>
                          <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">
                            提升复杂推理、长文分析与多步骤任务的处理能力。
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] font-normal">
                        {!hasAvailableProviders || !provider.supportsThinking
                          ? "不支持"
                          : thinkingEnabled ? "已开启" : "未开启"}
                      </span>
                    </Toggle>
                  </TooltipTrigger>
                  <TooltipContent>
                    {!hasAvailableProviders || !provider.supportsThinking
                      ? "当前模型不支持深度思考"
                      : thinkingEnabled ? "关闭深度思考" : "开启深度思考"}
                  </TooltipContent>
                </Tooltip>
              ) : null}

              {showWebSearchToggle ? (
                <Tooltip>
                  <TooltipTrigger render={<span className="block w-full" />}>
                    <Toggle
                      id="settings-web-search-enabled"
                      data-settings-capability="web-search"
                      aria-label={webSearchEnabled ? "关闭联网搜索" : "开启联网搜索"}
                      pressed={webSearchEnabled}
                      onPressedChange={handleSettingsWebSearchToggle}
                      disabled={!hasAvailableProviders || !webSearchSupported}
                      className={cn(
                        "h-auto min-h-16 w-full justify-between gap-4 rounded-[16px] bg-transparent px-4 py-3 text-left font-normal text-[#8E8980] hover:bg-[#EEEEEA] hover:text-[#8E8980] aria-pressed:bg-transparent aria-pressed:text-[#287D46] aria-pressed:hover:bg-[#EEEEEA] aria-pressed:hover:text-[#287D46]",
                        (!hasAvailableProviders || !webSearchSupported) && "text-muted-foreground/40",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#EEEEEA]">
                          <Globe className="size-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-medium">联网搜索</span>
                          <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">
                            允许模型检索公开网络信息，用于补充最新法规与资料。
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] font-normal">
                        {!hasAvailableProviders || !webSearchSupported
                          ? "不支持"
                          : webSearchEnabled ? "已开启" : "未开启"}
                      </span>
                    </Toggle>
                  </TooltipTrigger>
                  <TooltipContent>
                    {!hasAvailableProviders || !webSearchSupported
                      ? `${provider.label} 不支持联网搜索`
                      : webSearchEnabled ? "关闭联网搜索" : "开启联网搜索"}
                  </TooltipContent>
                </Tooltip>
              ) : null}
            </div>
          </div>
        ) : null}

        {trailingContent}
      </div>
    )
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
