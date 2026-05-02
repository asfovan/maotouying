import { useCallback, useEffect, useMemo, useState } from "react"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import { saveLlmConfig } from "@/lib/project-store"
import { OCR_API_URL, OCR_MODEL, UNIFIED_ENDPOINT } from "@/lib/zhenguo-models"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"

export function SettingsView() {
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)

  const [endpoint, setEndpoint] = useState(llmConfig.endpoint)
  const [apiKey, setApiKey] = useState(llmConfig.apiKey)
  const [maxContextSize, setMaxContextSize] = useState(llmConfig.maxContextSize ?? 204800)
  const [ocrApiKey, setOcrApiKey] = useState(llmConfig.ocrApiKey)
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
              <Label htmlFor="ocrApiKey">OCR API Key</Label>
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
  )
}
