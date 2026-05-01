import { useEffect, useState } from "react"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import { saveLlmConfig } from "@/lib/project-store"
import { UNIFIED_ENDPOINT } from "@/lib/zhenguo-models"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function SettingsView() {
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)

  const [endpoint, setEndpoint] = useState(llmConfig.endpoint)
  const [apiKey, setApiKey] = useState(llmConfig.apiKey)
  const [maxContextSize, setMaxContextSize] = useState(llmConfig.maxContextSize ?? 204800)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setEndpoint(llmConfig.endpoint)
    setApiKey(llmConfig.apiKey)
    setMaxContextSize(llmConfig.maxContextSize ?? 204800)
  }, [llmConfig])

  async function handleSave() {
    const newConfig: LlmConfig = {
      ...llmConfig,
      endpoint: endpoint.trim() || UNIFIED_ENDPOINT,
      apiKey,
      maxContextSize,
    }

    setLlmConfig(newConfig)
    await saveLlmConfig(newConfig)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <div className="h-full overflow-auto p-8">
      <div className="mx-auto max-w-xl">
        <h2 className="mb-2 text-2xl font-bold">LLM 设置</h2>
        <p className="mb-6 text-sm text-muted-foreground">
          配置当前工作台使用的接入地址、统一 API Key 和上下文预算。
        </p>

        <div className="space-y-6">
          <div className="space-y-4 rounded-lg border p-4">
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
                OCR 引擎已默认开启，使用同一 API Key 自动接入。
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

          <Button onClick={handleSave} className="w-full">
            {saved ? "已保存！" : "保存设置"}
          </Button>
        </div>
      </div>
    </div>
  )
}
