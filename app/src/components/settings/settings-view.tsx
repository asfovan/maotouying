import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { DEFAULT_MAX_INPUT_CONTEXT_TOKENS, useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import type { LlmConfig, LlmSettingsSection } from "@/stores/app-store"
import { loadLlmConfig, saveLlmConfig } from "@/lib/project-store"
import { showToast } from "@/stores/toast-store"
import {
  normalizeProviderApiKeys,
  getConfiguredProviders,
  getProvider,
  OCR_API_URL,
  OCR_MODEL,
  type ProviderApiKeys,
  type ProviderId,
} from "@/lib/zhenguo-models"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  CredentialKeyRow,
  type ProviderKeyRowData,
} from "@/components/settings/provider-key-row"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import { cn } from "@/lib/utils"
import {
  ChevronDown,
  CircleCheck,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  RefreshCw,
  Settings2,
  Sparkles,
} from "lucide-react"
import deepseekLogo from "@/assets/provider-logos/deepseek.svg?no-inline"
import minimaxLogo from "@/assets/provider-logos/minimax.svg?no-inline"
import zhipuLogo from "@/assets/provider-logos/zhipu.svg?no-inline"
import zhenguoApiLogo from "@/assets/provider-logos/zhenguo-api.png"
import {
  BAIDU_OCR_MODES,
  type BaiduOcrMode,
  type BaiduOcrSettings,
} from "@/lib/ocr-providers"

export const ZHENGUO_MODEL_SCOPE_DESCRIPTION =
  "榛果API 仅提供 Claude 和 GPT 文本模型服务，同一把 Key 可用于这两类模型。"
export const ZHENGUO_MANAGED_KEY_DESCRIPTION =
  "由登录账户自动同步，可用于榛果API 提供的 Claude 和 GPT 模型。"

const ZHENGUO_HELP = (
  <>
    <p className="mb-2">
      {ZHENGUO_MODEL_SCOPE_DESCRIPTION} Key 由当前登录账户自动注入与更新。
    </p>
    <ol className="space-y-1.5 pl-1">
      <li>
        <span className="font-medium text-foreground">1. 登录猫头鹰账户。</span>
        登录或注册成功后，本端会自动同步账户下的网关 Key。
      </li>
      <li>
        <span className="font-medium text-foreground">2. 前往账户页管理。</span>
        在「账户 → API Key」中查看 masked Key 或重新生成。
      </li>
      <li>
        <span className="font-medium text-foreground">3. 余额不足时充值。</span>
        充值与用量入口将在账户页后续版本开放。
      </li>
    </ol>
    <p className="mt-3 rounded border border-amber-200/60 bg-amber-50/50 p-2 text-xs text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
      <span className="font-medium">注意:</span>余额只影响任务执行，不会移除或改写已经选择的榛果API 模型；余额不足时充值后即可继续使用。
    </p>
  </>
)

const DEEPSEEK_HELP = (
  <>
    <p className="mb-2">
      请前往{" "}
      <a
        href="https://platform.deepseek.com/sign_in"
        target="_blank"
        rel="noreferrer"
        className="text-emphasis hover:underline"
      >
        platform.deepseek.com/sign_in
      </a>{" "}
      控制台申请：
    </p>
    <ol className="space-y-1.5 pl-1">
      <li>
        <span className="font-medium text-foreground">1. 登录或注册账号。</span>
        创建新账号或登录已有账号。
      </li>
      <li>
        <span className="font-medium text-foreground">2. 完成必要的账户准备。</span>
        新账号通常需要先完成实名认证；轻度使用可先充值约 10 元。
      </li>
      <li>
        <span className="font-medium text-foreground">3. 新建 API Key。</span>
        进入「API Keys」&gt;「创建 API Key」。
      </li>
      <li>
        <span className="font-medium text-foreground">4. 回填并保存。</span>
        复制生成的 API Key，粘贴到上方输入框，失焦即自动保存。
      </li>
    </ol>
  </>
)

const MINIMAX_HELP = (
  <>
    <p className="mb-2">
      请前往{" "}
      <a
        href="https://platform.minimaxi.com/login"
        target="_blank"
        rel="noreferrer"
        className="text-emphasis hover:underline"
      >
        platform.minimaxi.com/login
      </a>{" "}
      控制台申请：
    </p>
    <ol className="space-y-1.5 pl-1">
      <li>
        <span className="font-medium text-foreground">1. 登录或注册账号。</span>
        创建新账号或登录已有账号。
      </li>
      <li>
        <span className="font-medium text-foreground">2. 新建 API Key。</span>
        进入「账户管理」&gt;「接口密钥」&gt;「创建新的 API Key」。
      </li>
      <li>
        <span className="font-medium text-foreground">3. 完成必要的账户准备。</span>
        新账号通常需要先完成实名认证；轻度使用可先充值约 10 元。
      </li>
      <li>
        <span className="font-medium text-foreground">4. 回填并保存。</span>
        复制生成的 API Key，粘贴到上方输入框，失焦即自动保存。
      </li>
    </ol>
  </>
)

export const KIMI_HELP = (
  <>
    <p className="mb-2">
      请前往{" "}
      <a
        href="https://platform.kimi.com/console"
        target="_blank"
        rel="noreferrer"
        className="text-emphasis hover:underline"
      >
        platform.kimi.com/console
      </a>{" "}
      控制台申请：
    </p>
    <ol className="space-y-1.5 pl-1">
      <li>
        <span className="font-medium text-foreground">1. 登录或注册账号。</span>
        创建新账号或登录已有账号。
      </li>
      <li>
        <span className="font-medium text-foreground">2. 新建 API Key。</span>
        点击左侧「API Key 管理」&gt;「新建 API Key」。
      </li>
      <li>
        <span className="font-medium text-foreground">3. 完成必要的账户准备。</span>
        新账号通常需要先完成实名认证；轻度使用可先充值约 10 元。
      </li>
      <li>
        <span className="font-medium text-foreground">4. 回填并保存。</span>
        复制生成的 API Key，粘贴到上方输入框，失焦即自动保存。
      </li>
    </ol>
  </>
)

const GLM_HELP = (
  <>
    <p className="mb-2">
      GLM 模型走智谱官方接口，同一把 Key 同时用于聊天和文档 OCR。请前往{" "}
      <a
        href="https://bigmodel.cn/"
        target="_blank"
        rel="noreferrer"
        className="text-emphasis hover:underline"
      >
        bigmodel.cn
      </a>{" "}
      控制台申请：
    </p>
    <ol className="space-y-1.5 pl-1">
      <li>
        <span className="font-medium text-foreground">1. 登录或注册账号。</span>
        在页面右上角点击"登录 / 注册"，创建新账号或登录已有账号。
      </li>
      <li>
        <span className="font-medium text-foreground">2. 完成必要的账户准备。</span>
        新账号通常需要先完成实名认证；轻度使用可先充值约 10 元。
      </li>
      <li>
        <span className="font-medium text-foreground">3. 新建 API Key。</span>
        点击右上角"控制台"，依次进入"API Key" &gt; "新建 API Key"。
      </li>
      <li>
        <span className="font-medium text-foreground">4. 回填并保存。</span>
        复制生成的 API Key，粘贴到上方输入框，失焦即自动保存。
      </li>
    </ol>
  </>
)

const BAIDU_OCR_HELP = (
  <>
    <p className="mb-2">
      请前往百度智能云的{" "}
      <a
        href="https://console.bce.baidu.com/ai-engine/ocr/overview/index"
        target="_blank"
        rel="noreferrer"
        className="text-emphasis hover:underline"
      >
        OCR 控制台
      </a>{" "}
      创建应用并获取接口凭据：
    </p>
    <ol className="space-y-1.5 pl-1">
      <li>
        <span className="font-medium text-foreground">1. 登录或注册账号。</span>
        创建新账号或登录已有账号。
      </li>
      <li>
        <span className="font-medium text-foreground">2. 完成必要的账户准备。</span>
        新账号通常需要先完成实名认证；轻度使用可先充值约 10 元。
      </li>
      <li>
        <span className="font-medium text-foreground">3. 创建 OCR 应用。</span>
        点击左侧菜单的「应用列表」，再点击「创建应用」。
      </li>
      <li>
        <span className="font-medium text-foreground">4. 回填并保存。</span>
        创建完成后返回「应用列表」，分别复制 API Key 和 Secret Key，粘贴到上方对应输入框；输入框失焦后会自动保存。
      </li>
    </ol>
  </>
)

const API_KEY_ROWS: readonly ProviderKeyRowData[] = [
  {
    id: "zhenguo",
    label: "榛果API",
    endpointHint: "api.zhenguo.ai",
    providerIds: ["openai", "anthropic"],
    help: ZHENGUO_HELP,
  },
  {
    id: "kimi",
    label: "KIMI",
    endpointHint: "api.moonshot.cn",
    providerIds: ["kimi"],
    help: KIMI_HELP,
  },
  {
    id: "minimax",
    label: "MiniMax",
    endpointHint: "api.minimax.chat",
    providerIds: ["minimax"],
    help: MINIMAX_HELP,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    endpointHint: "api.deepseek.com",
    providerIds: ["deepseek"],
    help: DEEPSEEK_HELP,
  },
]

const GLM_OCR_ROW: ProviderKeyRowData = {
  id: "glm",
  label: "GLM",
  endpointHint: "open.bigmodel.cn · 主 OCR，同时用于聊天与联网搜索",
  providerIds: ["glm"],
  help: GLM_HELP,
}

type SettingsTab = "models" | "ocr"
type ProviderGroupId = "zhenguo" | "glm" | "kimi" | "minimax" | "deepseek"
type ModelPaneId = ProviderGroupId | "default-model" | "advanced-settings"

interface ProviderGroupDef {
  id: ProviderGroupId
  label: string
  providerIds: readonly ProviderId[]
  logo?: string
  icon?: typeof Moon
  baseUrl: string
}

const PROVIDER_GROUPS: readonly ProviderGroupDef[] = [
  {
    id: "zhenguo",
    label: "榛果API",
    providerIds: ["openai", "anthropic"],
    logo: zhenguoApiLogo,
    baseUrl: getProvider("openai").baseUrl,
  },
  {
    id: "glm",
    label: "GLM",
    providerIds: ["glm"],
    logo: zhipuLogo,
    baseUrl: getProvider("glm").baseUrl,
  },
  {
    id: "kimi",
    label: "KIMI",
    providerIds: ["kimi"],
    icon: Moon,
    baseUrl: getProvider("kimi").baseUrl,
  },
  {
    id: "minimax",
    label: "MiniMax",
    providerIds: ["minimax"],
    logo: minimaxLogo,
    baseUrl: getProvider("minimax").baseUrl,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    providerIds: ["deepseek"],
    logo: deepseekLogo,
    baseUrl: getProvider("deepseek").baseUrl,
  },
]

function getProviderGroup(groupId: ProviderGroupId): ProviderGroupDef {
  return PROVIDER_GROUPS.find((group) => group.id === groupId) ?? PROVIDER_GROUPS[0]
}

function getProviderGroupId(providerId: ProviderId): ProviderGroupId {
  if (providerId === "openai" || providerId === "anthropic") return "zhenguo"
  return providerId
}

function getSettingsTab(section: LlmSettingsSection): SettingsTab {
  if (section === "ocr") return "ocr"
  return "models"
}

function getProviderKeyRow(groupId: ProviderGroupId): ProviderKeyRowData {
  return API_KEY_ROWS.find((row) => row.id === groupId) ?? GLM_OCR_ROW
}

function getPersistedConfigSnapshot(config: LlmConfig): string {
  return JSON.stringify({
    ...config,
    apiKeys: normalizeProviderApiKeys(config.apiKeys),
    ocrApiUrl: OCR_API_URL,
    ocrModel: OCR_MODEL,
  })
}

export function getEditableLlmConfigSnapshot(
  apiKeys: ProviderApiKeys,
  baiduOcr: BaiduOcrSettings,
  maxInputContextTokens: number,
): string {
  return JSON.stringify({
    apiKeys: normalizeProviderApiKeys(apiKeys),
    baiduOcr,
    maxInputContextTokens,
  })
}

export function shouldSyncIncomingLlmConfig(
  currentDraftSnapshot: string,
  lastSavedEditableSnapshot: string,
): boolean {
  return currentDraftSnapshot === lastSavedEditableSnapshot
}

export function SettingsView() {
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)
  const activeSection = useAppStore((state) => state.llmSettingsSection)
  const setActiveSection = useAppStore((state) => state.setLlmSettingsSection)
  const setSettingsSection = useAppStore((state) => state.setSettingsSection)
  const setAccountTab = useAppStore((state) => state.setAccountTab)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const managedKeySyncStatus = useAuthStore((state) => state.managedKeySyncStatus)
  const managedKeySyncError = useAuthStore((state) => state.managedKeySyncError)

  const [apiKeys, setApiKeys] = useState<ProviderApiKeys>(() => normalizeProviderApiKeys(llmConfig.apiKeys))
  const [baiduOcr, setBaiduOcr] = useState<BaiduOcrSettings>(() => ({ ...llmConfig.baiduOcr }))
  const [maxInputContextTokens, setMaxInputContextTokens] = useState(
    llmConfig.maxInputContextTokens ?? DEFAULT_MAX_INPUT_CONTEXT_TOKENS,
  )
  const [selectedModelPane, setSelectedModelPane] = useState<ModelPaneId>(() => (
    getProviderGroupId(llmConfig.selectedProvider)
  ))
  const lastSavedSnapshot = useRef<string>(getPersistedConfigSnapshot(llmConfig))
  const lastSavedEditableSnapshot = useRef<string>(getEditableLlmConfigSnapshot(
    normalizeProviderApiKeys(llmConfig.apiKeys),
    llmConfig.baiduOcr,
    llmConfig.maxInputContextTokens ?? DEFAULT_MAX_INPUT_CONTEXT_TOKENS,
  ))
  const currentDraftEditableSnapshot = useRef(lastSavedEditableSnapshot.current)
  currentDraftEditableSnapshot.current = getEditableLlmConfigSnapshot(
    apiKeys,
    baiduOcr,
    maxInputContextTokens,
  )

  useEffect(() => {
    if (!shouldSyncIncomingLlmConfig(
      currentDraftEditableSnapshot.current,
      lastSavedEditableSnapshot.current,
    )) {
      return
    }
    setApiKeys(normalizeProviderApiKeys(llmConfig.apiKeys))
    setBaiduOcr({ ...llmConfig.baiduOcr })
    setMaxInputContextTokens(llmConfig.maxInputContextTokens ?? DEFAULT_MAX_INPUT_CONTEXT_TOKENS)
    lastSavedEditableSnapshot.current = getEditableLlmConfigSnapshot(
      normalizeProviderApiKeys(llmConfig.apiKeys),
      llmConfig.baiduOcr,
      llmConfig.maxInputContextTokens ?? DEFAULT_MAX_INPUT_CONTEXT_TOKENS,
    )
    lastSavedSnapshot.current = getPersistedConfigSnapshot(llmConfig)
  }, [llmConfig])

  useEffect(() => {
    if (activeSection === "advanced") {
      setActiveSection("chat-model")
    }
  }, [activeSection, setActiveSection])

  const draftLlmConfig = useMemo<LlmConfig>(
    () => ({
      ...llmConfig,
      apiKeys: normalizeProviderApiKeys(apiKeys),
      baiduOcr,
      maxInputContextTokens,
      ocrApiUrl: OCR_API_URL,
      ocrModel: OCR_MODEL,
    }),
    [apiKeys, baiduOcr, llmConfig, maxInputContextTokens],
  )

  const persistLlmConfig = useCallback(
    (nextConfig: LlmConfig, options?: { silent?: boolean }) => {
      const normalizedConfig: LlmConfig = {
        ...nextConfig,
        apiKeys: normalizeProviderApiKeys(nextConfig.apiKeys),
        ocrApiUrl: OCR_API_URL,
        ocrModel: OCR_MODEL,
      }

      const snapshot = getPersistedConfigSnapshot(normalizedConfig)
      const changed = snapshot !== lastSavedSnapshot.current
      lastSavedSnapshot.current = snapshot
      lastSavedEditableSnapshot.current = getEditableLlmConfigSnapshot(
        normalizedConfig.apiKeys,
        normalizedConfig.baiduOcr,
        normalizedConfig.maxInputContextTokens ?? DEFAULT_MAX_INPUT_CONTEXT_TOKENS,
      )

      setLlmConfig(normalizedConfig)
      if (userId === null) return
      void saveLlmConfig(userId, normalizedConfig).catch((error) => {
        console.error("Failed to persist LLM config:", error)
        showToast("保存失败，请检查日志", "error")
      })

      if (changed && !options?.silent) {
        showToast("已保存", "success")
      }
    },
    [setLlmConfig, userId],
  )

  function handleApiKeyChange(providerIds: readonly ProviderId[], value: string) {
    setApiKeys((current) => {
      const next = { ...current }
      for (const id of providerIds) {
        next[id] = value
      }
      return next
    })
  }

  const configuredProviderIds = useMemo(
    () => new Set(getConfiguredProviders(apiKeys).map((provider) => provider.id)),
    [apiKeys],
  )
  const configuredProviderCount = useMemo(
    () => PROVIDER_GROUPS.filter((group) => (
      group.providerIds.some((providerId) => configuredProviderIds.has(providerId))
    )).length,
    [configuredProviderIds],
  )
  function commitDraft() {
    persistLlmConfig(draftLlmConfig)
  }

  function handleTabChange(value: string | null) {
    if (value === "models") {
      setActiveSection("chat-model")
    } else if (value === "ocr") {
      setActiveSection("ocr")
    }
  }

  function handleOpenAccountKeys() {
    setAccountTab("keys")
    setSettingsSection("account")
  }

  async function retryManagedKeySync() {
    if (userId === null) return
    const auth = useAuthStore.getState()
    if (auth.status !== "authenticated" || auth.user?.id !== userId) return
    const generation = auth.generation
    const isCurrent = () => {
      const current = useAuthStore.getState()
      return current.generation === generation
        && current.status === "authenticated"
        && current.user?.id === userId
    }
    useAuthStore.setState({ managedKeySyncStatus: "syncing", managedKeySyncError: null })
    try {
      const savedConfig = await loadLlmConfig(userId)
      if (!isCurrent()) return
      if (savedConfig) {
        setLlmConfig(savedConfig)
      }
      await useAuthStore.getState().syncActiveKey()
    } catch (error) {
      if (!isCurrent()) return
      useAuthStore.setState({
        managedKeySyncStatus: "error",
        managedKeySyncError: error instanceof Error ? error.message : String(error),
      })
      showToast("模型配置或榛果API Key 同步失败，请稍后重试", "error")
    }
  }

  const activeTab = getSettingsTab(activeSection)
  const selectedProviderGroup = selectedModelPane === "default-model" || selectedModelPane === "advanced-settings"
    ? null
    : getProviderGroup(selectedModelPane)

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#FAF9F5]">
      <header className="shrink-0 py-3 pr-11 pl-6 sm:pt-6 sm:pb-3 sm:pl-8">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold tracking-tight">模型</h2>
            <p className="mt-1 text-xs text-muted-foreground">管理模型接入、文档识别与高级能力</p>
          </div>
          <span className="inline-flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
            <CircleCheck className="size-3.5 text-[#566B5F]" aria-hidden="true" />
            配置自动保存
          </span>
        </div>

        <Tabs value={activeTab} onValueChange={handleTabChange} className="mt-4 w-fit gap-0">
          <TabsList className="relative h-9 rounded-full bg-[#EFEEE9] p-1">
            <TabsIndicator className="rounded-full bg-[#FAF9F5] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
            <TabsTrigger
              value="models"
              className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
            >
              文本模型
            </TabsTrigger>
            <TabsTrigger
              value="ocr"
              className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
            >
              文档 OCR
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      {activeTab === "models" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden px-3 pb-3 sm:px-4 sm:pb-4">
          <aside className="flex w-[218px] shrink-0 flex-col border-r border-[#E1DED7] bg-[#FAF9F5] px-3 py-2">
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <h3 className="text-xs font-medium text-foreground">模型供应商</h3>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {configuredProviderCount}/{PROVIDER_GROUPS.length}
              </span>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
              <div className="space-y-0.5">
                {PROVIDER_GROUPS.map((group) => {
                  const active = group.id === selectedModelPane
                  const configured = group.providerIds.some(
                    (providerId) => configuredProviderIds.has(providerId),
                  )

                  return (
                    <Button
                      unstyled
                      key={group.id}
                      type="button"
                      onClick={() => {
                        setSelectedModelPane(group.id)
                        setActiveSection("chat-model")
                      }}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-[14px] px-2.5 py-1.5 text-left transition-colors hover:bg-[#EEEEEA] focus-visible:bg-[#EEEEEA]",
                        active
                          ? "bg-[#EEEEEA]"
                          : "bg-transparent",
                      )}
                    >
                      <ProviderMark providerGroup={group} />
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{group.label}</span>
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          configured ? "bg-[#5D8B6C]" : "bg-[#C8C5BE]",
                        )}
                        aria-label={configured ? "已配置" : "未配置"}
                      />
                    </Button>
                  )
                })}
              </div>

              <div className="mt-[18px] mb-2 border-t border-[#E1DED7]" />

              <Button
                unstyled
                type="button"
                onClick={() => {
                  setSelectedModelPane("default-model")
                  setActiveSection("chat-model")
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[14px] px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-[#EEEEEA] focus-visible:bg-[#EEEEEA]",
                  selectedModelPane === "default-model" ? "bg-[#EEEEEA]" : "bg-transparent",
                )}
              >
                <span className="flex size-8 shrink-0 items-center justify-center" aria-hidden="true">
                  <Sparkles className="size-4 text-[#8B7455]" />
                </span>
                默认模型
              </Button>

              <Button
                unstyled
                type="button"
                onClick={() => {
                  setSelectedModelPane("advanced-settings")
                  setActiveSection("advanced")
                }}
                className={cn(
                  "mt-0.5 hidden w-full items-center gap-2.5 rounded-[14px] px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-[#EEEEEA] focus-visible:bg-[#EEEEEA]",
                  selectedModelPane === "advanced-settings" ? "bg-[#EEEEEA]" : "bg-transparent",
                )}
              >
                <span className="flex size-8 shrink-0 items-center justify-center" aria-hidden="true">
                  <Settings2 className="size-4 text-[#766B5C]" />
                </span>
                高级设置
              </Button>
            </div>
          </aside>

          <ScrollArea
            fadeEdges
            className="min-h-0 min-w-0 flex-1 bg-[#FAF9F5] [--scroll-fade-color:#FAF9F5]"
          >
            <div className="mx-auto w-full max-w-3xl p-4 sm:p-5">
              {selectedProviderGroup ? (
                <ProviderDetailSection
                  providerGroup={selectedProviderGroup}
                  apiKeys={apiKeys}
                  onApiKeyChange={handleApiKeyChange}
                  onCommit={commitDraft}
                  onOpenAccountKeys={() => void handleOpenAccountKeys()}
                  managedKeySyncStatus={managedKeySyncStatus}
                  managedKeySyncError={managedKeySyncError}
                  onRetryManagedKeySync={() => void retryManagedKeySync()}
                />
              ) : selectedModelPane === "default-model" ? (
                <DefaultModelSection
                  draftLlmConfig={draftLlmConfig}
                  persistLlmConfig={persistLlmConfig}
                />
              ) : (
                <AdvancedSection
                  maxInputContextTokens={maxInputContextTokens}
                  onMaxInputContextTokensChange={setMaxInputContextTokens}
                  onCommit={commitDraft}
                />
              )}
            </div>
          </ScrollArea>
        </div>
      ) : (
        <ScrollArea
          fadeEdges
          className="min-h-0 flex-1 [--scroll-fade-color:#FAF9F5]"
        >
          <div className="mx-auto w-full max-w-4xl px-6 pt-2 pb-10 sm:px-8">
            <OcrSection
              apiKeys={apiKeys}
              baiduOcr={baiduOcr}
              onBaiduOcrChange={setBaiduOcr}
              onCommit={commitDraft}
              draftLlmConfig={draftLlmConfig}
              persistLlmConfig={persistLlmConfig}
            />
          </div>
        </ScrollArea>
      )}
    </div>
  )
}

interface SectionHeaderProps {
  title: string
  description: string
}

function SectionHeader({ title, description }: SectionHeaderProps) {
  return (
    <div className="mb-5">
      <h3 className="text-base font-semibold tracking-tight">{title}</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
    </div>
  )
}

function ProviderMark({ providerGroup, className }: { providerGroup: ProviderGroupDef; className?: string }) {
  const Icon = providerGroup.icon
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center",
        className,
      )}
      aria-hidden="true"
    >
      {providerGroup.logo ? (
        <img src={providerGroup.logo} alt="" className="size-5 object-contain" />
      ) : Icon ? (
        <Icon className="size-5 text-[#111111]" />
      ) : null}
    </span>
  )
}

interface ProviderDetailSectionProps {
  providerGroup: ProviderGroupDef
  apiKeys: ProviderApiKeys
  onApiKeyChange: (providerIds: readonly ProviderId[], value: string) => void
  onCommit: () => void
  onOpenAccountKeys: () => void
  managedKeySyncStatus: ReturnType<typeof useAuthStore.getState>["managedKeySyncStatus"]
  managedKeySyncError: string | null
  onRetryManagedKeySync: () => void
}

function ProviderDetailSection({
  providerGroup,
  apiKeys,
  onApiKeyChange,
  onCommit,
  onOpenAccountKeys,
  managedKeySyncStatus,
  managedKeySyncError,
  onRetryManagedKeySync,
}: ProviderDetailSectionProps) {
  const [showApiKey, setShowApiKey] = useState(false)
  const keyRow = getProviderKeyRow(providerGroup.id)
  const managedByAccount = keyRow.id === "zhenguo"
  const apiKey = apiKeys[providerGroup.providerIds[0]] ?? ""

  useEffect(() => {
    setShowApiKey(false)
  }, [providerGroup.id])

  return (
    <section className="max-w-2xl space-y-7 bg-[#FAF9F5] px-1 py-2" data-provider-detail={providerGroup.id}>
      <Collapsible className="space-y-3" data-provider-endpoint-section>
        <div className="flex min-h-8 min-w-0 items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">API Base URL</p>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              当前供应商请求使用的接口地址。
            </p>
          </div>
          <CollapsibleTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="group ml-auto h-8 shrink-0 rounded-full px-3 text-[11px] font-normal text-[#566B5F] hover:bg-[#EEF1ED] hover:text-[#42564B]"
              />
            }
          >
            配置指南
            <ChevronDown className="size-3.5 transition-transform group-data-[panel-open]:rotate-180" aria-hidden="true" />
          </CollapsibleTrigger>
        </div>

        <span
          className="block truncate text-xs leading-5 text-foreground"
          data-provider-base-url
        >
          {providerGroup.baseUrl}
        </span>

        <CollapsibleContent className="rounded-[16px] bg-[#EEEEEA] p-4 text-[11px] leading-5 text-muted-foreground">
          {keyRow.help}
        </CollapsibleContent>
      </Collapsible>

      <div className="space-y-4 border-t border-[#E1DED7] pt-6" data-provider-credential-section>
        <div className="flex min-w-0 items-start justify-between gap-4">
          <div className="min-w-0">
            <Label
              htmlFor={`provider-api-key-${providerGroup.id}`}
              className="flex items-center gap-1.5 text-xs font-medium text-foreground"
            >
              <KeyRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
              API Key
            </Label>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              {managedByAccount
                ? ZHENGUO_MANAGED_KEY_DESCRIPTION
                : "密钥仅保存在系统凭据管理器中，输入框失焦后自动保存。"}
            </p>
          </div>
          {managedByAccount ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenAccountKeys}
              className="h-8 shrink-0 rounded-full px-3 text-[11px] font-normal text-[#566B5F] hover:bg-[#EEF1ED] hover:text-[#42564B]"
            >
              去账户页查看
            </Button>
          ) : null}
        </div>

        <div className="relative">
          <Input
            id={`provider-api-key-${providerGroup.id}`}
            type={showApiKey ? "text" : "password"}
            value={apiKey}
            readOnly={managedByAccount}
            onBlur={managedByAccount ? undefined : onCommit}
            onChange={managedByAccount
              ? undefined
              : (event) => onApiKeyChange(keyRow.providerIds, event.target.value)}
            placeholder={managedByAccount ? "由当前登录账户自动管理" : `填写 ${providerGroup.label} API Key`}
            className="h-10 rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 pr-11 shadow-none"
          />
          <Button
            unstyled
            type="button"
            aria-label={showApiKey ? "隐藏 API Key" : "显示 API Key"}
            disabled={!apiKey}
            onClick={() => setShowApiKey((current) => !current)}
            className="absolute top-1/2 right-1 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#9A9A94] hover:bg-[#F2F0EB] hover:text-foreground disabled:opacity-35"
          >
            {showApiKey ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          </Button>
        </div>
        {managedByAccount ? (
          <div className="flex items-start justify-between gap-3 rounded-xl bg-[#EEEEEA] px-3 py-2 text-[11px] leading-5 text-muted-foreground">
            <span>
              {getManagedKeySyncDescription(managedKeySyncStatus, Boolean(apiKey), managedKeySyncError)}
            </span>
            {(managedKeySyncStatus === "missing" || managedKeySyncStatus === "error") ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 shrink-0 rounded-full px-2.5 text-[11px]"
                onClick={onRetryManagedKeySync}
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                重试
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}

function getManagedKeySyncDescription(
  status: ReturnType<typeof useAuthStore.getState>["managedKeySyncStatus"],
  hasCachedKey: boolean,
  error: string | null,
): string {
  if (status === "available") return "已从当前账号同步榛果API Key。"
  if (status === "missing") return "当前账号没有可用的榛果API Key；默认模型设置保持不变。"
  if (status === "error") {
    return hasCachedKey
      ? `正在使用本机缓存 Key；后台同步失败：${error ?? "请稍后重试"}`
      : `榛果API Key 同步失败：${error ?? "请稍后重试"}`
  }
  if (status === "syncing") {
    return hasCachedKey ? "正在后台校准账号 Key，本机缓存 Key 可立即使用。" : "正在同步当前账号的榛果API Key。"
  }
  return hasCachedKey ? "已加载本机缓存 Key，等待后台校准。" : "等待同步当前账号的榛果API Key。"
}

interface DefaultModelSectionProps {
  draftLlmConfig: LlmConfig
  persistLlmConfig: (nextConfig: LlmConfig) => void
}

function DefaultModelSection({
  draftLlmConfig,
  persistLlmConfig,
}: DefaultModelSectionProps) {
  return (
    <section className="max-w-2xl space-y-7 bg-[#FAF9F5] px-1 py-2" data-default-model-section>
      <p className="text-xs leading-5 text-muted-foreground">
        设置助手对话、文书起草和法律分析统一使用的模型。
      </p>

      <LlmModelSelector
        className="w-full"
        config={draftLlmConfig}
        onChange={persistLlmConfig}
        variant="settings"
      />
    </section>
  )
}

interface OcrSectionProps {
  apiKeys: ProviderApiKeys
  baiduOcr: BaiduOcrSettings
  onBaiduOcrChange: (value: BaiduOcrSettings) => void
  onCommit: () => void
  draftLlmConfig: LlmConfig
  persistLlmConfig: (nextConfig: LlmConfig) => void
}

export function OcrSection({
  apiKeys,
  baiduOcr,
  onBaiduOcrChange,
  onCommit,
  draftLlmConfig,
  persistLlmConfig,
}: OcrSectionProps) {
  const hasGlm = Boolean(apiKeys.glm.trim())
  const hasBaiduApiKey = Boolean(baiduOcr.apiKey.trim())
  const hasBaiduSecretKey = Boolean(baiduOcr.secretKey.trim())
  const hasBaidu = hasBaiduApiKey && hasBaiduSecretKey
  const hasPartialBaidu = (hasBaiduApiKey || hasBaiduSecretKey) && !hasBaidu

  function updateBaidu(next: BaiduOcrSettings) {
    onBaiduOcrChange(next)
  }

  function handleModeChange(value: BaiduOcrMode) {
    const next = { ...baiduOcr, mode: value }
    onBaiduOcrChange(next)
    persistLlmConfig({ ...draftLlmConfig, baiduOcr: next })
  }

  return (
    <section>
      <div className="space-y-8 py-2">
        <div className="space-y-4">
          <div className="flex min-h-8 min-w-0 items-center gap-2">
            <span
              className={cn("size-2 shrink-0 rounded-full", hasGlm ? "bg-emerald-500" : "bg-muted-foreground/30")}
              aria-hidden="true"
            />
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              <h4 className="text-xs font-medium text-foreground">GLM OCR</h4>
              <span className="text-[11px] text-muted-foreground">open.bigmodel.cn · glm-ocr</span>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              {hasGlm ? "已配置" : "未配置"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-[16px] bg-[#EEEEEA] px-4 py-3.5">
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#566B5F]" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-foreground">共享模型配置</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                    与“模型供应商”中的 GLM 共用 API Key，无需在此重复填写。
                  </p>
                </div>
              </div>
            </div>
            <div className="rounded-[16px] bg-[#EEEEEA] px-4 py-3.5">
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#9A7955]" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-foreground">自动选择识别服务</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                    默认优先使用 GLM-OCR；遇到限流或瞬时故障时自动切换百度，未配置 GLM 时也可独立使用百度 OCR。
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="border-t border-[#E1DED7]" />

        <CredentialKeyRow
          label="百度 OCR"
          endpointHint="aip.baidubce.com · GLM 瞬时故障时自动接管"
          configured={hasBaidu}
          help={BAIDU_OCR_HELP}
          helpTitle="如何获取 API Key 与 Secret Key"
          className="rounded-none border-0 bg-transparent p-0 shadow-none hover:border-transparent"
          guideHelp
        >
          <div className="space-y-5 pt-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="baiduOcrApiKey" className="text-xs font-normal text-muted-foreground">
                  API Key
                </Label>
                <Input
                  id="baiduOcrApiKey"
                  type="password"
                  value={baiduOcr.apiKey}
                  onBlur={onCommit}
                  onChange={(event) => updateBaidu({ ...baiduOcr, apiKey: event.target.value })}
                  placeholder="填写百度 OCR API Key"
                  className="h-10 rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="baiduOcrSecretKey" className="text-xs font-normal text-muted-foreground">
                  Secret Key
                </Label>
                <Input
                  id="baiduOcrSecretKey"
                  type="password"
                  value={baiduOcr.secretKey}
                  onBlur={onCommit}
                  onChange={(event) => updateBaidu({ ...baiduOcr, secretKey: event.target.value })}
                  placeholder="填写百度 OCR Secret Key"
                  className="h-10 rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none"
                />
              </div>
            </div>
            {hasPartialBaidu && (
              <p className="text-xs text-red-600 dark:text-red-400">
                API Key 与 Secret Key 需要同时填写，当前百度 fallback 尚未启用。
              </p>
            )}

            <fieldset className="space-y-3 border-t pt-5">
              <legend className="text-xs text-muted-foreground">识别模式</legend>
              <RadioGroup
                value={baiduOcr.mode}
                onValueChange={(value) => {
                  if (value) handleModeChange(value as BaiduOcrMode)
                }}
                className="grid gap-3 sm:grid-cols-3"
                aria-label="百度 OCR 识别模式"
              >
                {BAIDU_OCR_MODES.map((mode) => {
                  const selected = mode.id === baiduOcr.mode
                  return (
                    <Label
                      key={mode.id}
                      htmlFor={`baiduOcrMode-${mode.id}`}
                      className={cn(
                        "cursor-pointer items-start rounded-xl border px-3.5 py-3 transition-colors",
                        selected
                          ? "border-[#D8D5CE] bg-[#EEEEEA]"
                          : "border-[#E7E4DD] bg-[#FAF9F5] hover:bg-[#F2F0EB]",
                      )}
                    >
                      <RadioGroupItem
                        id={`baiduOcrMode-${mode.id}`}
                        value={mode.id}
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-foreground">{mode.label}</span>
                        <span className="mt-1.5 block text-[11px] font-normal leading-4 text-muted-foreground">
                          {mode.description}
                          {mode.id !== "document_parse" && " 遇到不兼容格式时自动使用文档解析。"}
                        </span>
                      </span>
                    </Label>
                  )
                })}
              </RadioGroup>
            </fieldset>
          </div>
        </CredentialKeyRow>
      </div>
    </section>
  )
}

interface AdvancedSectionProps {
  maxInputContextTokens: number
  onMaxInputContextTokensChange: (value: number) => void
  onCommit: () => void
}

function AdvancedSection({
  maxInputContextTokens,
  onMaxInputContextTokensChange,
  onCommit,
}: AdvancedSectionProps) {
  return (
    <section className="bg-[#FAF9F5] px-1 py-1">
      <SectionHeader
        title="高级设置"
        description="配置模型调用时的上下文预算。"
      />
      <div className="max-w-sm space-y-2">
        <Label htmlFor="maxInputContextTokens" className="text-xs font-normal text-muted-foreground">
          输入上下文上限（估算 token）
        </Label>
        <Input
          id="maxInputContextTokens"
          type="number"
          min={32768}
          step={4096}
          value={String(maxInputContextTokens)}
          onBlur={onCommit}
          onChange={(event) => onMaxInputContextTokensChange(
            Math.max(32768, Number(event.target.value) || DEFAULT_MAX_INPUT_CONTEXT_TOKENS),
          )}
          className="h-10 rounded-xl border-[#E1DED7] bg-[#FAF9F5] px-3 shadow-none"
        />
        <p className="text-[11px] text-muted-foreground">
          应用会结合模型上限并预留安全余量；超长对话会自动压缩旧轮次，不会删除本地原文。
        </p>
      </div>
    </section>
  )
}
