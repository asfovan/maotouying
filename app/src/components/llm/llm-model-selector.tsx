import {
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react"
import { Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { getLlmModelCapabilities } from "@/lib/llm-model-capabilities"
import {
  selectLlmModel,
  updateSelectedModelThinkingLevel,
} from "@/lib/llm-thinking-config"
import { cn } from "@/lib/utils"
import {
  type EffortLevel,
  type LlmConfig,
} from "@/stores/app-store"
import { useAuthStore, useBalanceState } from "@/stores/auth-store"
import {
  getModelEffortLevels,
  getModelLabel,
  getProvider,
  getProviderAccessState,
  getProviders,
  normalizeModelEffortLevel,
  normalizeModel,
  reasoningControlSupportsEffort,
  reasoningControlSupportsToggle,
  type ProviderAccessState,
  type ProviderDef,
  type ProviderId,
} from "@/lib/zhenguo-models"

const NO_PROVIDER_VALUE = "__no_provider__"
const EFFORT_LABELS: Record<EffortLevel, string> = {
  low: "low",
  high: "high",
  xhigh: "xhigh",
  max: "max",
}

interface LlmModelSelectorProps {
  className?: string
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
  trailingContent?: ReactNode
  variant?: "compact" | "settings"
}

export function LlmModelSelector({
  className,
  config,
  onChange,
  trailingContent,
  variant = "compact",
}: LlmModelSelectorProps) {
  const balanceState = useBalanceState()
  const authenticated = useAuthStore((state) => state.status === "authenticated" && state.user !== null)
  const managedKeySyncStatus = useAuthStore((state) => state.managedKeySyncStatus)
  const accessContext = useMemo(
    () => ({ authenticated, managedKeySyncStatus }),
    [authenticated, managedKeySyncStatus],
  )
  const providers = getProviders()
  const selectableProviders = useMemo(
    () => providers.filter((item) => (
      item.credentialSource === "account-managed"
      || Boolean(config.apiKeys[item.id]?.trim())
      || item.id === config.selectedProvider
    )),
    [config.apiKeys, config.selectedProvider, providers],
  )
  const hasSelectableProviders = selectableProviders.length > 0
  const provider = getProvider(config.selectedProvider)
  const providerAccessState = getProviderAccessState(
    provider.id,
    config.apiKeys,
    balanceState,
    accessContext,
  )
  const selectedModel = normalizeModel(provider.id, config.selectedModel)
  const providerLabel = getProviderAccessLabel(provider, providerAccessState)

  function handleProviderChange(value: string | null) {
    if (!value) return

    const nextProvider = getProvider(value as ProviderId)
    onChange(selectLlmModel(config, nextProvider.id, nextProvider.defaultModel))
  }

  function handleModelChange(value: string | null) {
    if (!value) return

    onChange(selectLlmModel(config, provider.id, value))
  }

  if (variant === "settings") {
    return (
      <div className={cn("space-y-7", className)}>
        <div className="grid gap-4 sm:grid-cols-[minmax(180px,0.8fr)_minmax(260px,1.2fr)]">
          <div className="space-y-2">
            <Label htmlFor="settings-default-provider" className="text-xs font-normal text-muted-foreground">
              模型供应商
            </Label>
            <Select
              value={hasSelectableProviders ? provider.id : NO_PROVIDER_VALUE}
              onValueChange={handleProviderChange}
              disabled={!hasSelectableProviders}
            >
              <SelectTrigger
                id="settings-default-provider"
                className="h-10 w-full rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none"
              >
                <SelectValue>{() => providerLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {hasSelectableProviders
                  ? selectableProviders.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {getProviderAccessLabel(
                          item,
                          getProviderAccessState(item.id, config.apiKeys, balanceState, accessContext),
                        )}
                      </SelectItem>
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
            <Select value={selectedModel} onValueChange={handleModelChange}>
              <SelectTrigger
                id="settings-default-model"
                className="h-10 w-full rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none"
              >
                <SelectValue>{() => getModelLabel(provider.id, selectedModel)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {provider.models.map((model) => (
                  <SelectItem key={model.id} value={model.id}>{model.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <p className="text-xs font-medium text-foreground">模型能力</p>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              此处与聊天输入框中的模型设置共享并自动保存。
            </p>
          </div>
          <ModelCapabilityControls config={config} onChange={onChange} variant="settings" />
        </div>

        {trailingContent}
      </div>
    )
  }

  return (
    <div className={cn("flex min-w-0 flex-nowrap items-center gap-2 text-xs", className)}>
      <TechSelect
        ariaLabel="选择模型提供商"
        disabled={!hasSelectableProviders}
        value={hasSelectableProviders ? provider.id : NO_PROVIDER_VALUE}
        valueLabel={providerLabel}
        onValueChange={handleProviderChange}
      >
        {hasSelectableProviders
          ? selectableProviders.map((item) => (
              <TechSelectItem
                key={item.id}
                value={item.id}
                selected={item.id === provider.id}
              >
                {getProviderAccessLabel(
                  item,
                  getProviderAccessState(item.id, config.apiKeys, balanceState, accessContext),
                )}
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
        value={selectedModel}
        valueLabel={getModelLabel(provider.id, selectedModel)}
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

      <ModelSettingsPopover config={config} onChange={onChange} />

      {trailingContent}
    </div>
  )
}

interface ModelCapabilityControlsProps {
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
  variant?: "popover" | "settings"
}

export function ModelCapabilityControls({
  config,
  onChange,
  variant = "popover",
}: ModelCapabilityControlsProps) {
  const capabilities = getLlmModelCapabilities(config)
  const settings = variant === "settings"
  const showEffort = reasoningControlSupportsEffort(capabilities.reasoningControl)
  const showThinkingToggle = reasoningControlSupportsToggle(capabilities.reasoningControl)
  const thinkingControlCopy = config.selectedProvider === "minimax"
    ? {
        description: "将模型的思考内容与最终回答分开显示。",
        label: "展示思考过程",
      }
    : {
        description: "提升推理、长文分析与多步骤任务的处理能力。",
        label: "开启深度思考",
      }

  return (
    <div
      className={cn("space-y-4", settings && "rounded-[16px] bg-[#F4F2EC] p-4")}
      data-model-capability-controls
      data-reasoning-control={capabilities.reasoningControl}
    >
      {showThinkingToggle ? (
        <CapabilitySwitchRow
          id={settings ? "settings-thinking-enabled" : "popover-thinking-enabled"}
          checked={capabilities.thinkingEnabled}
          description={thinkingControlCopy.description}
          label={thinkingControlCopy.label}
          onCheckedChange={(checked) => {
            onChange(updateSelectedModelThinkingLevel(config, checked ? "high" : "off"))
          }}
        />
      ) : null}

      {showEffort ? <EffortControl config={config} onChange={onChange} /> : null}

      <CapabilitySwitchRow
        id={settings ? "settings-web-search-enabled" : "popover-web-search-enabled"}
        checked={capabilities.webSearchEnabled}
        description={
          capabilities.webSearchSupported
            ? "允许当前模型检索公开网络信息。"
            : "当前模型不支持联网搜索"
        }
        disabled={!capabilities.webSearchSupported}
        label="联网搜索"
        onCheckedChange={(checked) => {
          if (!capabilities.webSearchSupported) return
          onChange({ ...config, webSearchEnabled: checked })
        }}
      />
    </div>
  )
}

function ModelSettingsPopover({ config, onChange }: ModelCapabilityControlsProps) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            unstyled
            variant="ghost"
            type="button"
            aria-label="模型设置"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-transparent text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        }
      >
        <Settings2 className="size-3.5" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-[min(20rem,calc(100vw-2rem))] gap-4 rounded-xl p-4"
      >
        <PopoverHeader>
          <PopoverTitle>模型设置</PopoverTitle>
          <PopoverDescription className="text-xs">
            调整会同步到“设置 → 默认模型”并自动保存。
          </PopoverDescription>
        </PopoverHeader>
        <ModelCapabilityControls config={config} onChange={onChange} />
      </PopoverContent>
    </Popover>
  )
}

function EffortControl({ config, onChange }: Omit<ModelCapabilityControlsProps, "variant">) {
  const effortLevels = getModelEffortLevels(config.selectedProvider, config.selectedModel)
  const effectiveEffortLevel = normalizeModelEffortLevel(
    config.selectedProvider,
    config.selectedModel,
    config.effortLevel,
  )
  const effortIndex = effortLevels.indexOf(effectiveEffortLevel)
  const [sliderPosition, setSliderPosition] = useState(effortIndex)

  useEffect(() => {
    setSliderPosition(effortIndex)
  }, [effortIndex])

  function getSliderValue(value: number | readonly number[]): number {
    return typeof value === "number" ? value : (value[0] ?? effortIndex)
  }

  function commitEffortIndex(nextIndex: number) {
    const snappedIndex = Math.max(0, Math.min(effortLevels.length - 1, Math.round(nextIndex)))
    const nextLevel = effortLevels[snappedIndex]
    setSliderPosition(snappedIndex)
    if (!nextLevel || nextLevel === effectiveEffortLevel) return
    onChange({ ...config, effortLevel: nextLevel })
  }

  function handleSliderKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const currentIndex = Math.round(sliderPosition)
    let nextIndex: number | null = null

    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      nextIndex = currentIndex - 1
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      nextIndex = currentIndex + 1
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = effortLevels.length - 1
    }

    if (nextIndex === null) return
    event.preventDefault()
    event.stopPropagation()
    commitEffortIndex(nextIndex)
  }

  return (
    <div
      className="space-y-3"
      data-model-capability="effort"
      data-effort-level={effectiveEffortLevel}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <Label className="text-xs font-medium text-foreground">推理强度</Label>
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            独立设置模型的推理投入强度。
          </p>
        </div>
        <span className="shrink-0 text-xs font-medium text-emphasis">
          {EFFORT_LABELS[effectiveEffortLevel]}
        </span>
      </div>
      <div className="px-2.5" data-slider-snap="on-release">
        <Slider
          aria-label="推理强度"
          min={0}
          max={effortLevels.length - 1}
          step={0.01}
          value={sliderPosition}
          onKeyDownCapture={handleSliderKeyDown}
          onValueChange={(value, eventDetails) => {
            const nextPosition = getSliderValue(value)
            if (eventDetails.reason === "track-press") {
              commitEffortIndex(nextPosition)
              return
            }
            setSliderPosition(nextPosition)
          }}
          onValueCommitted={(value, eventDetails) => {
            if (eventDetails.reason !== "track-press") {
              commitEffortIndex(getSliderValue(value))
            }
          }}
        />
      </div>
      <div className="grid grid-cols-3 px-2.5 text-[10px] text-muted-foreground" aria-hidden="true">
        {effortLevels.map((level, index) => (
          <span
            key={level}
            className={cn(
              index === 1 && "text-center",
              index === 2 && "text-right",
              level === effectiveEffortLevel && "font-medium text-foreground",
            )}
          >
            {EFFORT_LABELS[level]}
          </span>
        ))}
      </div>
    </div>
  )
}

interface CapabilitySwitchRowProps {
  checked: boolean
  description: string
  disabled?: boolean
  id: string
  label: string
  onCheckedChange: (checked: boolean) => void
}

function CapabilitySwitchRow({
  checked,
  description,
  disabled,
  id,
  label,
  onCheckedChange,
}: CapabilitySwitchRowProps) {
  return (
    <div
      className={cn("flex items-center justify-between gap-4", disabled && "opacity-60")}
      data-model-capability={id.includes("web-search") ? "web-search" : "thinking"}
    >
      <div className="min-w-0">
        <Label htmlFor={id} className="text-xs font-medium text-foreground">{label}</Label>
        <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{description}</p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={onCheckedChange}
      />
    </div>
  )
}

function getProviderAccessLabel(
  provider: ProviderDef,
  accessState: ProviderAccessState,
): string {
  if (accessState === "balance-pending") {
    return `${provider.label}（余额待确认）`
  }
  if (accessState === "insufficient-balance") {
    return `${provider.label}（余额不足）`
  }
  if (accessState === "available-cached-syncing") return `${provider.label}（缓存 Key，同步中）`
  if (accessState === "available-cached-sync-error") return `${provider.label}（缓存 Key，同步失败）`
  if (accessState === "login-required") return `${provider.label}（需要登录）`
  if (accessState === "managed-key-syncing") return `${provider.label}（Key 同步中）`
  if (accessState === "managed-key-missing") return `${provider.label}（账号无 Key）`
  if (accessState === "managed-key-error") return `${provider.label}（Key 同步失败）`
  if (accessState === "user-key-missing") return `${provider.label}（未配置 Key）`
  return provider.label
}

interface TechSelectProps {
  ariaLabel: string
  children: ReactNode
  disabled?: boolean
  onValueChange: (value: string | null) => void
  value: string
  valueLabel: string
}

function TechSelect({
  ariaLabel,
  children,
  disabled,
  onValueChange,
  value,
  valueLabel,
}: TechSelectProps) {
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger
        aria-label={ariaLabel}
        disabled={disabled}
        className="h-8 w-fit min-w-0 justify-start gap-1 overflow-hidden border-0 bg-transparent px-1.5 font-mono text-[12px] shadow-none hover:bg-accent focus-visible:ring-ring"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2d4793]" aria-hidden="true" />
        <SelectValue className="min-w-0 truncate text-foreground">{() => valueLabel}</SelectValue>
      </SelectTrigger>
      <SelectContent>{children}</SelectContent>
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
            selected ? "bg-[#2d4793]" : "bg-transparent",
          )}
          aria-hidden="true"
        />
        <span>{children}</span>
      </span>
    </SelectItem>
  )
}
