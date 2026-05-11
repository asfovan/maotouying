import { useCallback, useEffect, useMemo, useState } from "react"
import { CircleHelp } from "lucide-react"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import { saveLlmConfig } from "@/lib/project-store"
import {
  normalizeProviderApiKeys,
  OCR_API_URL,
  OCR_MODEL,
  type ProviderApiKeys,
  type ProviderId,
} from "@/lib/zhenguo-models"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import { cn } from "@/lib/utils"

interface ApiKeyRow {
  id: string
  label: string
  endpointHint: string
  providerIds: readonly ProviderId[]
  help: string
}

const API_KEY_ROWS: readonly ApiKeyRow[] = [
  {
    id: "zhenguo",
    label: "OpenAI / Anthropic",
    endpointHint: "api.zhenguo.ai 网关",
    providerIds: ["openai", "anthropic"],
    help: "OpenAI 与 Anthropic 模型统一经 zhenguo 网关中转，需要从管理员处获取一把 zhenguo Key。具体获取流程待补充。",
  },
  {
    id: "glm",
    label: "GLM",
    endpointHint: "open.bigmodel.cn",
    providerIds: ["glm"],
    help: "GLM 模型走智谱官方接口。前往 open.bigmodel.cn 控制台申请 API Key。详细步骤待补充。",
  },
  {
    id: "minimax",
    label: "MiniMax",
    endpointHint: "api.minimax.chat",
    providerIds: ["minimax"],
    help: "MiniMax 模型走官方接口。前往 platform.minimaxi.com 申请 API Key。详细步骤待补充。",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    endpointHint: "api.deepseek.com",
    providerIds: ["deepseek"],
    help: "DeepSeek 模型走官方接口。前往 platform.deepseek.com 申请 API Key。详细步骤待补充。",
  },
]

export function SettingsView() {
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)

  const [apiKeys, setApiKeys] = useState<ProviderApiKeys>(() => normalizeProviderApiKeys(llmConfig.apiKeys))
  const [maxContextSize, setMaxContextSize] = useState(llmConfig.maxContextSize ?? 204800)
  const [ocrApiKey, setOcrApiKey] = useState(llmConfig.ocrApiKey)
  const [ocrApiKeyHelpOpen, setOcrApiKeyHelpOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const [activeKeyTab, setActiveKeyTab] = useState<string>(API_KEY_ROWS[0].id)

  const activeRow = useMemo(
    () => API_KEY_ROWS.find((row) => row.id === activeKeyTab) ?? API_KEY_ROWS[0],
    [activeKeyTab],
  )

  useEffect(() => {
    setApiKeys(normalizeProviderApiKeys(llmConfig.apiKeys))
    setMaxContextSize(llmConfig.maxContextSize ?? 204800)
    setOcrApiKey(llmConfig.ocrApiKey)
  }, [llmConfig])

  const draftLlmConfig = useMemo<LlmConfig>(
    () => ({
      ...llmConfig,
      apiKeys: normalizeProviderApiKeys(apiKeys),
      maxContextSize,
      ocrApiUrl: OCR_API_URL,
      ocrApiKey,
      ocrModel: OCR_MODEL,
    }),
    [apiKeys, llmConfig, maxContextSize, ocrApiKey],
  )

  const persistLlmConfig = useCallback(
    (nextConfig: LlmConfig) => {
      const normalizedConfig: LlmConfig = {
        ...nextConfig,
        apiKeys: normalizeProviderApiKeys(nextConfig.apiKeys),
        ocrApiUrl: OCR_API_URL,
        ocrModel: OCR_MODEL,
      }

      setLlmConfig(normalizedConfig)
      void saveLlmConfig(normalizedConfig).catch((error) => {
        console.error("Failed to persist LLM config:", error)
      })
    },
    [setLlmConfig],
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

  async function handleSave() {
    const normalizedConfig: LlmConfig = {
      ...draftLlmConfig,
      apiKeys: normalizeProviderApiKeys(draftLlmConfig.apiKeys),
    }
    await saveLlmConfig(normalizedConfig)
    setLlmConfig(normalizedConfig)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <TooltipProvider delay={200}>
      <div className="h-full overflow-auto p-8">
        <div className="mx-auto max-w-3xl">
          <h2 className="mb-2 text-2xl font-bold">LLM 设置</h2>
          <p className="mb-6 text-sm text-muted-foreground">
            配置当前工作台使用的模型接入、上下文预算和 OCR 接入。
          </p>

          <div className="space-y-6">
            <div className="space-y-4 rounded-lg border p-4">
              <div className="space-y-1">
                <h3 className="font-semibold">聊天模型</h3>
                <p className="text-xs text-muted-foreground">
                  用于配置助手对话、文书起草和法律分析使用的统一模型服务。
                </p>
              </div>

              <div className="space-y-2">
                <Label>模型选择</Label>
                <LlmModelSelector
                  className="rounded-md border bg-muted/20 px-2 py-2"
                  config={draftLlmConfig}
                  onChange={persistLlmConfig}
                />
                <p className="text-xs text-muted-foreground">
                  这里和右侧 chat panel 的模型选择保持同步，默认提供商为 OpenAI。
                </p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <Label>API Keys</Label>
                  <p className="text-xs text-muted-foreground">
                    OpenAI 和 Anthropic 共用一把 zhenguo 网关 Key；GLM / MiniMax / DeepSeek 走各自官方接口，使用独立 Key。
                  </p>
                </div>
                <div className="flex flex-col gap-3 rounded-lg border bg-card p-3 sm:flex-row sm:gap-0">
                  <div
                    role="tablist"
                    aria-orientation="vertical"
                    className="flex flex-row gap-1 overflow-x-auto sm:min-w-[160px] sm:flex-col sm:space-y-0.5 sm:gap-0 sm:overflow-visible sm:border-r sm:pr-2"
                  >
                    {API_KEY_ROWS.map((row) => {
                      const hasKey = (apiKeys[row.providerIds[0]] ?? "").trim().length > 0
                      const active = row.id === activeRow.id
                      return (
                        <button
                          key={row.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setActiveKeyTab(row.id)}
                          className={cn(
                            "flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors sm:w-full",
                            active
                              ? "bg-primary/10 text-primary"
                              : "text-muted-foreground hover:bg-accent hover:text-foreground",
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 shrink-0 rounded-full",
                              hasKey ? "bg-emerald-500" : "bg-muted-foreground/40",
                            )}
                            aria-hidden
                          />
                          <span className="truncate">{row.label}</span>
                        </button>
                      )
                    })}
                  </div>

                  <div role="tabpanel" className="flex-1 space-y-3 sm:pl-4">
                    <div className="space-y-0.5">
                      <div className="text-sm font-medium">{activeRow.label}</div>
                      <div className="text-xs text-muted-foreground">{activeRow.endpointHint}</div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`apiKey-${activeRow.id}`}>API Key</Label>
                      <Input
                        id={`apiKey-${activeRow.id}`}
                        type="password"
                        value={apiKeys[activeRow.providerIds[0]] ?? ""}
                        onBlur={() => persistLlmConfig(draftLlmConfig)}
                        onChange={(event) => handleApiKeyChange(activeRow.providerIds, event.target.value)}
                        placeholder={`填写 ${activeRow.label} API Key`}
                      />
                    </div>

                    <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
                      <div className="font-medium text-foreground">如何获取 API Key</div>
                      <p>{activeRow.help}</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="maxContextSize">上下文字符预算</Label>
                <Input
                  id="maxContextSize"
                  type="number"
                  min={1024}
                  step={1024}
                  value={String(maxContextSize)}
                  onChange={(event) => setMaxContextSize(Number(event.target.value) || 204800)}
                />
                <p className="text-xs text-muted-foreground">
                  控制单次发送给模型的最大上下文字符数。
                </p>
              </div>
            </div>

            <div className="space-y-4 rounded-lg border p-4">
              <h3 className="font-semibold">文档 OCR</h3>
              <p className="text-xs text-muted-foreground">
                OCR 默认使用独立的 GLM-OCR 接口和独立 API Key，不与聊天模型共享 Key。
              </p>

              <div className="space-y-2">
                <Label htmlFor="ocrApiUrl">OCR API 地址</Label>
                <Input
                  id="ocrApiUrl"
                  value={OCR_API_URL}
                  placeholder={OCR_API_URL}
                  disabled
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="ocrApiKey">OCR API Key</Label>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          aria-label="如何获取 OCR API Key？"
                          onClick={() => setOcrApiKeyHelpOpen(true)}
                          className="inline-flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      }
                    >
                      <CircleHelp className="h-3.5 w-3.5" />
                    </TooltipTrigger>
                    <TooltipContent>如何获取 API Key？</TooltipContent>
                  </Tooltip>
                </div>
                <Input
                  id="ocrApiKey"
                  type="password"
                  value={ocrApiKey}
                  onChange={(event) => setOcrApiKey(event.target.value)}
                  placeholder="填写 GLM-OCR API Key"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="ocrModel">OCR 模型</Label>
                <Input
                  id="ocrModel"
                  value={OCR_MODEL}
                  placeholder={OCR_MODEL}
                  disabled
                />
              </div>
            </div>

            <Button onClick={handleSave} className="w-full">
              {saved ? "已保存！" : "保存设置"}
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={ocrApiKeyHelpOpen} onOpenChange={setOcrApiKeyHelpOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>如何获取 OCR API Key？</DialogTitle>
            <DialogDescription>
              请访问{" "}
              <a href="https://bigmodel.cn/" target="_blank" rel="noreferrer">
                bigmodel.cn
              </a>{" "}
              进入控制台申请 API Key
            </DialogDescription>
          </DialogHeader>
          <ol className="space-y-4 text-sm leading-6 text-foreground">
            <li>
              <span className="font-medium">1. 登录或注册账号。</span>
              <div className="mt-1 text-muted-foreground">
                在页面右上角点击“登录 / 注册”，创建新账号或登录已有账号。
              </div>
            </li>
            <li>
              <span className="font-medium">2. 完成必要的账户准备。</span>
              <div className="mt-1 text-muted-foreground">
                新账号通常需要先完成实名认证；轻度使用可先充值约 10 元。
              </div>
            </li>
            <li>
              <span className="font-medium">3. 新建 API Key。</span>
              <div className="mt-1 text-muted-foreground">
                点击右上角“控制台”，依次进入“API Key” &gt; “新建 API Key”。
              </div>
            </li>
            <li>
              <span className="font-medium">4. 回填并保存。</span>
              <div className="mt-1 text-muted-foreground">
                复制生成的 API Key，粘贴到当前 OCR API Key 输入框，然后保存设置。
              </div>
            </li>
          </ol>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              知道了
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  )
}

