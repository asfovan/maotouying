import { useCallback, useEffect, useMemo, useState } from "react"
import { CircleHelp } from "lucide-react"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import { saveLlmConfig } from "@/lib/project-store"
import { OCR_API_URL, OCR_MODEL, UNIFIED_ENDPOINT } from "@/lib/zhenguo-models"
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

export function SettingsView() {
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)

  const [endpoint, setEndpoint] = useState(llmConfig.endpoint)
  const [apiKey, setApiKey] = useState(llmConfig.apiKey)
  const [maxContextSize, setMaxContextSize] = useState(llmConfig.maxContextSize ?? 204800)
  const [ocrApiKey, setOcrApiKey] = useState(llmConfig.ocrApiKey)
  const [ocrApiKeyHelpOpen, setOcrApiKeyHelpOpen] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setEndpoint(llmConfig.endpoint)
    setApiKey(llmConfig.apiKey)
    setMaxContextSize(llmConfig.maxContextSize ?? 204800)
    setOcrApiKey(llmConfig.ocrApiKey)
  }, [llmConfig])

  const draftLlmConfig = useMemo<LlmConfig>(
    () => ({
      ...llmConfig,
      endpoint: endpoint.trim() || UNIFIED_ENDPOINT,
      apiKey,
      maxContextSize,
      ocrApiUrl: OCR_API_URL,
      ocrApiKey,
      ocrModel: OCR_MODEL,
    }),
    [apiKey, endpoint, llmConfig, maxContextSize, ocrApiKey],
  )

  const persistLlmConfig = useCallback(
    (nextConfig: LlmConfig) => {
      const normalizedConfig: LlmConfig = {
        ...nextConfig,
        endpoint: nextConfig.endpoint.trim() || UNIFIED_ENDPOINT,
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

  async function handleSave() {
    await saveLlmConfig(draftLlmConfig)
    setLlmConfig(draftLlmConfig)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <TooltipProvider delay={200}>
      <div className="h-full overflow-auto p-8">
        <div className="mx-auto max-w-xl">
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

              <div className="space-y-2">
                <Label htmlFor="endpoint">接入地址</Label>
                <Input
                  id="endpoint"
                  value={endpoint}
                  placeholder={UNIFIED_ENDPOINT}
                  disabled
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="apiKey">API Key</Label>
                <Input
                  id="apiKey"
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder="sk-..."
                />
                <p className="text-xs text-muted-foreground">
                  聊天模型通过统一 Key 接入；OCR 使用下方独立 API Key。
                </p>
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
