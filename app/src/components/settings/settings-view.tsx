import { useAppStore } from "@/stores/app-store"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useState, useEffect } from "react"
import { saveLlmConfig } from "@/lib/project-store"
import type { LlmConfig } from "@/stores/app-store"

const PROVIDERS = [
  { value: "minimax" as const, label: "MiniMax", models: ["MiniMax-M2.7", "MiniMax-M2.7-highspeed"] },
  { value: "custom" as const, label: "Custom", models: [] },
  { value: "zhenguoai" as const, label: "榛果AI", models: [] },
]

export function SettingsView() {
  const llmConfig = useAppStore((s) => s.llmConfig)
  const setLlmConfig = useAppStore((s) => s.setLlmConfig)

  const [provider, setProvider] = useState(llmConfig.provider)
  const [apiKey, setApiKey] = useState(llmConfig.apiKey)
  const [model, setModel] = useState(llmConfig.model)
  const [customModel, setCustomModel] = useState(
    llmConfig.provider === "custom" ? llmConfig.model : "",
  )
  const [customEndpoint, setCustomEndpoint] = useState(llmConfig.customEndpoint)
  const [maxContextSize, setMaxContextSize] = useState(llmConfig.maxContextSize ?? 204800)
  const [zhenguoClaudeApiKey, setZhenguoClaudeApiKey] = useState(llmConfig.zhenguoClaudeApiKey)
  const [zhenguoOpenaiApiKey, setZhenguoOpenaiApiKey] = useState(llmConfig.zhenguoOpenaiApiKey)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setProvider(llmConfig.provider)
    setApiKey(llmConfig.apiKey)
    setModel(llmConfig.model)
    if (llmConfig.provider === "custom") {
      setCustomModel(llmConfig.model)
    }
    setCustomEndpoint(llmConfig.customEndpoint)
    setMaxContextSize(llmConfig.maxContextSize ?? 204800)
    setZhenguoClaudeApiKey(llmConfig.zhenguoClaudeApiKey)
    setZhenguoOpenaiApiKey(llmConfig.zhenguoOpenaiApiKey)
  }, [llmConfig])

  const currentProvider = PROVIDERS.find((p) => p.value === provider)

  async function handleSave() {
    const newConfig: LlmConfig = {
      provider,
      apiKey,
      model: provider === "custom" ? customModel : model,
      customEndpoint,
      maxContextSize,
      zhenguoClaudeApiKey,
      zhenguoOpenaiApiKey,
      zhenguoChannel: llmConfig.zhenguoChannel,
      zhenguoModel: llmConfig.zhenguoModel,
      zhenguoReasoningEffort: llmConfig.zhenguoReasoningEffort,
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
          配置当前工作台使用的模型提供商、模型名称和上下文预算。
        </p>

        <div className="space-y-6">
          <div className="space-y-4 rounded-lg border p-4">
            <h3 className="font-semibold">LLM 提供商</h3>

            <div className="space-y-2">
              <Label>提供商</Label>
              <div className="flex flex-wrap gap-2">
                {PROVIDERS.map((p) => (
                  <button
                    key={p.value}
                    onClick={() => {
                      setProvider(p.value)
                      if (p.models.length > 0) {
                        setModel(p.models[0] || "")
                      }
                    }}
                    className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
                      provider === p.value
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border hover:bg-accent"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {provider === "zhenguoai" && (
              <>
                <div className="space-y-2">
                  <Label>Endpoint</Label>
                  <div className="rounded-md border bg-muted px-3 py-2 text-sm text-muted-foreground">
                    https://api.zhenguo.ai（硬编码，不可修改）
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="zhenguoClaudeApiKey">Claude API Key（CLAUDE GROUP）</Label>
                  <Input
                    id="zhenguoClaudeApiKey"
                    type="password"
                    value={zhenguoClaudeApiKey}
                    onChange={(e) => setZhenguoClaudeApiKey(e.target.value)}
                    placeholder="sk-..."
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="zhenguoOpenaiApiKey">OpenAI API Key（GPT GROUP）</Label>
                  <Input
                    id="zhenguoOpenaiApiKey"
                    type="password"
                    value={zhenguoOpenaiApiKey}
                    onChange={(e) => setZhenguoOpenaiApiKey(e.target.value)}
                    placeholder="sk-..."
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  两把 Key 分别绑定中转站的 CLAUDE / GPT group。聊天界面可随时在两条通道之间切换，无需回到中转站换 group。
                </p>
              </>
            )}

            {provider === "custom" && (
              <div className="space-y-2">
                <Label htmlFor="customEndpoint">自定义接口地址</Label>
                <Input
                  id="customEndpoint"
                  value={customEndpoint}
                  onChange={(e) => setCustomEndpoint(e.target.value)}
                  placeholder="https://your-api.example.com/v1"
                />
                <p className="text-xs text-muted-foreground">
                  填写兼容 OpenAI Chat Completions 的 `/v1` 根地址。
                </p>
              </div>
            )}

            {provider !== "zhenguoai" && (
              <div className="space-y-2">
                <Label htmlFor="apiKey">API 密钥</Label>
                <Input
                  id="apiKey"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    provider === "custom"
                      ? "如接口需要，请填写 API 密钥"
                      : `${currentProvider?.label ?? "LLM"} API 密钥`
                  }
                />
              </div>
            )}

            {provider !== "zhenguoai" && (
              <div className="space-y-2">
                <Label htmlFor="model">模型</Label>
                {currentProvider && currentProvider.models.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                      {currentProvider.models.map((m) => (
                        <button
                          key={m}
                          onClick={() => setModel(m)}
                          className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
                            model === m
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border hover:bg-accent"
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    <Input
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="也可以手动填写自定义模型名"
                    />
                  </div>
                ) : (
                  <Input
                    id="model"
                    value={provider === "custom" ? customModel : model}
                    onChange={(e) => {
                      if (provider === "custom") {
                        setCustomModel(e.target.value)
                        return
                      }
                      setModel(e.target.value)
                    }}
                    placeholder="输入模型名称"
                  />
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="maxContextSize">上下文字符预算</Label>
              <Input
                id="maxContextSize"
                type="number"
                min={1024}
                step={1024}
                value={String(maxContextSize)}
                onChange={(e) => setMaxContextSize(Number(e.target.value) || 204800)}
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
