import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig, LlmSettingsSection } from "@/stores/app-store"
import { saveLlmConfig } from "@/lib/project-store"
import { providerSupportsWebSearch } from "@/lib/llm-providers"
import { showToast } from "@/stores/toast-store"
import {
  normalizeProviderApiKeys,
  OCR_API_URL,
  OCR_MODEL,
  PROVIDERS,
  type ProviderApiKeys,
  type ProviderId,
} from "@/lib/zhenguo-models"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import {
  CredentialKeyRow,
  ProviderKeyRow,
  type ProviderKeyRowData,
} from "@/components/settings/provider-key-row"
import { cn } from "@/lib/utils"
import {
  BAIDU_OCR_MODES,
  getBaiduOcrModeLabel,
  type BaiduOcrMode,
  type BaiduOcrSettings,
} from "@/lib/ocr-providers"

const ZHENGUO_HELP = (
  <>
    <p className="mb-2">
      OpenAI / Anthropic 模型统一走猫头鹰官方网关中转，同一把 Key 通用所有模型。
      Key 由当前登录账户自动注入与更新。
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
      <span className="font-medium">注意:</span>OpenAI / Anthropic 模型暂仅向有余额账户开放,请使用兑换码充值或选择 GLM / DeepSeek / MiniMax 等模型。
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
    label: "OpenAI / Anthropic",
    endpointHint: "api.zhenguo.ai",
    providerIds: ["openai", "anthropic"],
    help: ZHENGUO_HELP,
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

type SectionId = LlmSettingsSection

interface SectionDef {
  id: SectionId
  label: string
}

const SECTIONS: readonly SectionDef[] = [
  { id: "chat-model", label: "默认模型" },
  { id: "api-keys", label: "API Keys" },
  { id: "ocr", label: "文档 OCR" },
  { id: "advanced", label: "高级" },
]

export function SettingsView() {
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)
  const activeSection = useAppStore((state) => state.llmSettingsSection)
  const setActiveSection = useAppStore((state) => state.setLlmSettingsSection)

  const [apiKeys, setApiKeys] = useState<ProviderApiKeys>(() => normalizeProviderApiKeys(llmConfig.apiKeys))
  const [baiduOcr, setBaiduOcr] = useState<BaiduOcrSettings>(() => ({ ...llmConfig.baiduOcr }))
  const [maxContextSize, setMaxContextSize] = useState(llmConfig.maxContextSize ?? 204800)
  const lastSavedSnapshot = useRef<string>("")

  useEffect(() => {
    setApiKeys(normalizeProviderApiKeys(llmConfig.apiKeys))
    setBaiduOcr({ ...llmConfig.baiduOcr })
    setMaxContextSize(llmConfig.maxContextSize ?? 204800)
  }, [llmConfig])

  const draftLlmConfig = useMemo<LlmConfig>(
    () => ({
      ...llmConfig,
      apiKeys: normalizeProviderApiKeys(apiKeys),
      baiduOcr,
      maxContextSize,
      ocrApiUrl: OCR_API_URL,
      ocrModel: OCR_MODEL,
    }),
    [apiKeys, baiduOcr, llmConfig, maxContextSize],
  )

  const persistLlmConfig = useCallback(
    (nextConfig: LlmConfig, options?: { silent?: boolean }) => {
      const normalizedConfig: LlmConfig = {
        ...nextConfig,
        apiKeys: normalizeProviderApiKeys(nextConfig.apiKeys),
        ocrApiUrl: OCR_API_URL,
        ocrModel: OCR_MODEL,
      }

      const snapshot = JSON.stringify(normalizedConfig)
      const changed = snapshot !== lastSavedSnapshot.current
      lastSavedSnapshot.current = snapshot

      setLlmConfig(normalizedConfig)
      void saveLlmConfig(normalizedConfig).catch((error) => {
        console.error("Failed to persist LLM config:", error)
        showToast("保存失败，请检查日志", "error")
      })

      if (changed && !options?.silent) {
        showToast("已保存", "success")
      }
    },
    [setLlmConfig],
  )

  // Initialize snapshot from incoming config so the first non-change blur doesn't toast.
  useEffect(() => {
    lastSavedSnapshot.current = JSON.stringify({
      ...llmConfig,
      apiKeys: normalizeProviderApiKeys(llmConfig.apiKeys),
      ocrApiUrl: OCR_API_URL,
      ocrModel: OCR_MODEL,
    })
  }, [llmConfig])

  function handleApiKeyChange(providerIds: readonly ProviderId[], value: string) {
    setApiKeys((current) => {
      const next = { ...current }
      for (const id of providerIds) {
        next[id] = value
      }
      return next
    })
  }

  const configuredCount = useMemo(
    () => API_KEY_ROWS.filter((row) => (apiKeys[row.providerIds[0]] ?? "").trim().length > 0).length,
    [apiKeys],
  )
  const ocrConfiguredCount = useMemo(() => {
    const glmConfigured = Boolean((apiKeys.glm ?? "").trim())
    const baiduConfigured = Boolean(baiduOcr.apiKey.trim() && baiduOcr.secretKey.trim())
    return Number(glmConfigured) + Number(baiduConfigured)
  }, [apiKeys.glm, baiduOcr.apiKey, baiduOcr.secretKey])

  function commitDraft() {
    persistLlmConfig(draftLlmConfig)
  }

  return (
    <div className="flex h-full overflow-hidden">
      <aside className="flex w-48 shrink-0 flex-col border-r bg-left-sidebar px-3 py-6">
        <div className="px-2 pb-4">
          <h2 className="text-base font-semibold">LLM 设置</h2>
          <p className="mt-1 text-xs text-muted-foreground">配置模型接入</p>
        </div>
        <nav className="space-y-0.5">
          {SECTIONS.map((section) => {
            const active = section.id === activeSection
            const trailing = section.id === "api-keys"
              ? `${configuredCount}/${API_KEY_ROWS.length}`
              : section.id === "ocr"
                ? `${ocrConfiguredCount}/2`
                : null
            return (
              <Button unstyled
                variant="ghost"
                key={section.id}
                type="button"
                onClick={() => setActiveSection(section.id)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-[background-color,color,transform,box-shadow]",
                  active
                    ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                    : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
                )}
              >
                <span className="truncate">{section.label}</span>
                {trailing && (
                  <span
                    className={cn(
                      "shrink-0 text-xs tabular-nums",
                      active ? "text-emphasis/80" : "text-muted-foreground/70",
                    )}
                  >
                    {trailing}
                  </span>
                )}
              </Button>
            )
          })}
        </nav>
      </aside>

      <ScrollArea
        fadeEdges
        className="min-h-0 flex-1 [--scroll-fade-color:#FAF9F5]"
      >
        <div className="mx-auto max-w-2xl px-8 py-8">
          {activeSection === "chat-model" && (
            <ChatModelSection
              draftLlmConfig={draftLlmConfig}
              persistLlmConfig={persistLlmConfig}
            />
          )}

          {activeSection === "api-keys" && (
            <ApiKeysSection
              apiKeys={apiKeys}
              onChange={handleApiKeyChange}
              onCommit={commitDraft}
            />
          )}

          {activeSection === "ocr" && (
            <OcrSection
              apiKeys={apiKeys}
              onApiKeyChange={handleApiKeyChange}
              baiduOcr={baiduOcr}
              onBaiduOcrChange={setBaiduOcr}
              onCommit={commitDraft}
              draftLlmConfig={draftLlmConfig}
              persistLlmConfig={persistLlmConfig}
            />
          )}

          {activeSection === "advanced" && (
            <AdvancedSection
              maxContextSize={maxContextSize}
              onMaxContextSizeChange={setMaxContextSize}
              onCommit={commitDraft}
              draftLlmConfig={draftLlmConfig}
              persistLlmConfig={persistLlmConfig}
            />
          )}
        </div>
      </ScrollArea>
    </div>
  )
}

interface SectionHeaderProps {
  title: string
  description: string
}

function SectionHeader({ title, description }: SectionHeaderProps) {
  return (
    <div className="mb-6">
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  )
}

interface ChatModelSectionProps {
  draftLlmConfig: LlmConfig
  persistLlmConfig: (next: LlmConfig) => void
}

function ChatModelSection({ draftLlmConfig, persistLlmConfig }: ChatModelSectionProps) {
  const hasAnyKey = useMemo(
    () => PROVIDERS.some((p) => (draftLlmConfig.apiKeys[p.id] ?? "").trim().length > 0),
    [draftLlmConfig.apiKeys],
  )

  return (
    <section>
      <SectionHeader
        title="默认模型"
        description="设置助手对话、文书起草和法律分析使用的模型；与右侧 chat 面板保持同步。"
      />
      <div className="rounded-lg border bg-card p-4">
        <Label className="text-xs text-muted-foreground">当前模型</Label>
        <div className="mt-2">
          <LlmModelSelector
            className="rounded-md border bg-muted/20 px-2 py-2"
            config={draftLlmConfig}
            onChange={persistLlmConfig}
          />
        </div>
        {!hasAnyKey && (
          <p className="mt-3 text-xs text-muted-foreground">
            尚未配置任何 API Key。请先到「API Keys」分区添加至少一个 provider 的 Key。
          </p>
        )}
      </div>
    </section>
  )
}

interface ApiKeysSectionProps {
  apiKeys: ProviderApiKeys
  onChange: (providerIds: readonly ProviderId[], value: string) => void
  onCommit: () => void
}

function ApiKeysSection({ apiKeys, onChange, onCommit }: ApiKeysSectionProps) {
  return (
    <section>
      <SectionHeader
        title="API Keys"
        description="用于授权猫头鹰调用各家大模型服务，未配置的 provider 不会出现在模型选择列表中。"
      />
      <div className="space-y-3">
        {API_KEY_ROWS.map((row) => (
          <ProviderKeyRow
            key={row.id}
            row={row}
            value={apiKeys[row.providerIds[0]] ?? ""}
            onChange={onChange}
            onCommit={onCommit}
            readOnly={row.id === "zhenguo"}
          />
        ))}
      </div>
    </section>
  )
}

interface OcrSectionProps {
  apiKeys: ProviderApiKeys
  onApiKeyChange: (providerIds: readonly ProviderId[], value: string) => void
  baiduOcr: BaiduOcrSettings
  onBaiduOcrChange: (value: BaiduOcrSettings) => void
  onCommit: () => void
  draftLlmConfig: LlmConfig
  persistLlmConfig: (nextConfig: LlmConfig) => void
}

function OcrSection({
  apiKeys,
  onApiKeyChange,
  baiduOcr,
  onBaiduOcrChange,
  onCommit,
  draftLlmConfig,
  persistLlmConfig,
}: OcrSectionProps) {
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
      <SectionHeader
        title="文档 OCR"
        description="GLM-OCR 默认优先；遇到限流或瞬时故障时自动切换百度。未配置 GLM 时，百度也可独立使用。"
      />

      <div className="space-y-3">
        <ProviderKeyRow
          row={GLM_OCR_ROW}
          value={apiKeys.glm ?? ""}
          onChange={onApiKeyChange}
          onCommit={onCommit}
        />

        <CredentialKeyRow
          label="百度 OCR"
          endpointHint="aip.baidubce.com · GLM 瞬时故障时自动接管"
          configured={hasBaidu}
          help={BAIDU_OCR_HELP}
          helpTitle="如何获取 API Key 与 Secret Key"
        >
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="baiduOcrApiKey" className="sr-only">百度 OCR API Key</Label>
              <Input
                id="baiduOcrApiKey"
                type="password"
                value={baiduOcr.apiKey}
                onBlur={onCommit}
                onChange={(event) => updateBaidu({ ...baiduOcr, apiKey: event.target.value })}
                placeholder="填写百度 OCR API Key"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="baiduOcrSecretKey" className="sr-only">百度 OCR Secret Key</Label>
              <Input
                id="baiduOcrSecretKey"
                type="password"
                value={baiduOcr.secretKey}
                onBlur={onCommit}
                onChange={(event) => updateBaidu({ ...baiduOcr, secretKey: event.target.value })}
                placeholder="填写百度 OCR Secret Key"
              />
            </div>
            {hasPartialBaidu && (
              <p className="text-xs text-red-600 dark:text-red-400">
                API Key 与 Secret Key 需要同时填写，当前百度 fallback 尚未启用。
              </p>
            )}

            <div className="space-y-1.5 border-t pt-3">
              <Label htmlFor="baiduOcrMode" className="text-xs text-muted-foreground">
                识别模式
              </Label>
              <Select value={baiduOcr.mode} onValueChange={(value) => handleModeChange(value as BaiduOcrMode)}>
                <SelectTrigger id="baiduOcrMode">
                  <SelectValue>{() => getBaiduOcrModeLabel(baiduOcr.mode)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {BAIDU_OCR_MODES.map((mode) => (
                    <SelectItem key={mode.id} value={mode.id}>{mode.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {BAIDU_OCR_MODES.find((mode) => mode.id === baiduOcr.mode)?.description}
                {baiduOcr.mode !== "document_parse" && " 遇到 DOCX 等不兼容格式时会自动使用文档解析。"}
              </p>
            </div>
          </div>
        </CredentialKeyRow>
      </div>
    </section>
  )
}

interface AdvancedSectionProps {
  maxContextSize: number
  onMaxContextSizeChange: (value: number) => void
  onCommit: () => void
  draftLlmConfig: LlmConfig
  persistLlmConfig: (next: LlmConfig, options?: { silent?: boolean }) => void
}

function AdvancedSection({
  maxContextSize,
  onMaxContextSizeChange,
  onCommit,
  draftLlmConfig,
  persistLlmConfig,
}: AdvancedSectionProps) {
  function handleWebSearchToggle(checked: boolean) {
    persistLlmConfig({ ...draftLlmConfig, webSearchEnabled: checked })
  }

  // 当前 provider 是否能用联网搜索:OpenAI 走 Responses 原生 server tool,
  // GLM 走独立 Tool API 适配。Anthropic / MiniMax / DeepSeek 暂未适配,开关禁用。
  const webSearchSupported = providerSupportsWebSearch(draftLlmConfig.selectedProvider)

  return (
    <section>
      <SectionHeader
        title="高级"
        description="进阶配置项；通常无需修改默认值。"
      />
      <div className="space-y-4 rounded-lg border bg-card p-4">
        <div className="space-y-2">
          <Label htmlFor="maxContextSize">上下文字符预算</Label>
          <Input
            id="maxContextSize"
            type="number"
            min={1024}
            step={1024}
            value={String(maxContextSize)}
            onBlur={onCommit}
            onChange={(event) => onMaxContextSizeChange(Number(event.target.value) || 204800)}
          />
          <p className="text-xs text-muted-foreground">
            控制单次发送给模型的最大上下文字符数。
          </p>
        </div>

        <div className="space-y-2 border-t pt-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <Label
                htmlFor="webSearchEnabled"
                className={cn("cursor-pointer", !webSearchSupported && "cursor-not-allowed opacity-60")}
              >
                允许联网搜索
              </Label>
              <p className="text-xs text-muted-foreground">
                开启后，AI 可调用模型自带的联网搜索能力查最新法规、司法解释、新闻等公开信息（由各家模型自行计费，无需额外配置）。
                注意：检索关键词会发送至搜索服务，请勿在含敏感案件信息的会话中开启。
              </p>
            </div>
            <Switch
              id="webSearchEnabled"
              checked={draftLlmConfig.webSearchEnabled && webSearchSupported}
              onCheckedChange={handleWebSearchToggle}
              disabled={!webSearchSupported}
            />
          </div>
          {!webSearchSupported && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              当前模型（{draftLlmConfig.selectedProvider}）暂不支持联网搜索。
              请在「默认模型」切换到 OpenAI 或 GLM 后再启用。
              （Anthropic / MiniMax 的联网接入仍在适配中。）
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
