import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it } from "vitest"
import {
  OcrSection,
  KIMI_HELP,
  SettingsView,
  ZHENGUO_MANAGED_KEY_DESCRIPTION,
  ZHENGUO_MODEL_SCOPE_DESCRIPTION,
  getEditableLlmConfigSnapshot,
  shouldSyncIncomingLlmConfig,
} from "@/components/settings/settings-view"
import { useAppStore } from "@/stores/app-store"
import { getProvider } from "@/lib/zhenguo-models"

const initialLlmConfig = useAppStore.getState().llmConfig

describe("SettingsView", () => {
  beforeEach(() => {
    useAppStore.setState({
      llmSettingsSection: "chat-model",
      llmConfig: initialLlmConfig,
    })
  })

  it("renders the provider workbench with model configuration tabs", () => {
    const html = renderToStaticMarkup(<SettingsView />)

    expect(html).toContain("模型")
    expect(html).toContain("文本模型")
    expect(html).toContain("文档 OCR")
    // 输入上下文上限已并入「默认模型」面板，原先被隐藏的「高级设置」入口整体移除。
    expect(html).not.toContain("高级设置")
    expect(html).not.toContain("mt-0.5 hidden w-full")
    expect(html.match(/role="tab"/g)).toHaveLength(2)
    expect(html).not.toContain('value="advanced"')
    expect(html).toContain("模型供应商")
    expect(html).toContain("榛果API")
    expect(html).toContain("KIMI")
    expect(html).toContain("MiniMax")
    expect(html).toContain("DeepSeek")
    expect(html).toContain("默认模型")
    expect(html).toContain("API Base URL")
    expect(html).toContain("data-provider-base-url")
    expect(html).toContain("data-provider-endpoint-section")
    expect(html).toContain("data-provider-credential-section")
    expect(html).toContain('data-provider-detail="zhenguo"')
    expect(html).toContain("配置指南")
    expect(html).toContain("API Key")
    expect(ZHENGUO_MODEL_SCOPE_DESCRIPTION)
      .toBe("榛果API 仅提供 Claude 和 GPT 文本模型服务，同一把 Key 可用于这两类模型。")
    expect(ZHENGUO_MANAGED_KEY_DESCRIPTION)
      .toBe("由登录账户自动同步，可用于榛果API 提供的 Claude 和 GPT 模型。")
    expect(html).toContain(ZHENGUO_MANAGED_KEY_DESCRIPTION)
    expect(html).not.toContain("同一把 Key 通用所有模型")
    expect(html).not.toContain("榛果API提供的全部文本模型")
    expect(html).toContain("配置自动保存")
    expect(html.indexOf("API Base URL")).toBeLessThan(html.indexOf("配置指南"))
    expect(html).toContain("zhenguo-api.png")
    expect(html).toContain("zhipu.svg")
    expect(html).toContain("lucide-moon")
    expect(html).toContain("minimax.svg")
    expect(html).toContain("deepseek.svg")
    expect(html).not.toContain("openai.svg")
    expect(html).not.toContain("anthropic.svg")
    expect(html).not.toContain("gpt-5.6-")
    expect(html).not.toContain("provider-model-")
    expect(html).not.toContain("供应商名称")
    expect(html).not.toContain("API 格式")
    expect(html).not.toContain("深度思考")
    expect(html).not.toContain("联网搜索")
  })

  it("renders the KIMI console setup guide and official API endpoint", () => {
    const html = renderToStaticMarkup(<>{KIMI_HELP}</>)

    expect(getProvider("kimi").baseUrl).toBe("https://api.moonshot.cn/v1")
    expect(html).toContain('href="https://platform.kimi.com/console"')
    expect(html).toContain("点击左侧「API Key 管理」&gt;「新建 API Key」")
    expect(html).toContain("新账号通常需要先完成实名认证；轻度使用可先充值约 10 元")
    expect(html).toContain("复制生成的 API Key，粘贴到上方输入框，失焦即自动保存")
  })

  it("reuses the GLM provider configuration without exposing the key and renders Baidu modes as radios", () => {
    const llmConfig = {
      ...initialLlmConfig,
      apiKeys: {
        ...initialLlmConfig.apiKeys,
        glm: "shared-glm-ocr-key",
      },
    }

    const html = renderToStaticMarkup(
      <OcrSection
        apiKeys={llmConfig.apiKeys}
        baiduOcr={llmConfig.baiduOcr}
        onBaiduOcrChange={() => undefined}
        onCommit={() => undefined}
        draftLlmConfig={llmConfig}
        persistLlmConfig={() => undefined}
      />,
    )

    expect(html).not.toMatch(/<h3[^>]*>文档 OCR<\/h3>/)
    expect(html).toContain("共享模型配置")
    expect(html).toContain("与“模型供应商”中的 GLM 共用 API Key，无需在此重复填写")
    expect(html).toContain("自动选择识别服务")
    expect(html).toContain("未配置 GLM 时也可独立使用百度 OCR")
    expect(html).not.toContain("data-glm-ocr-key")
    expect(html).not.toContain("shared-glm-ocr-key")
    expect(html.match(/role="radio"/g)).toHaveLength(3)
    expect(html).toContain("百度 OCR 识别模式")
    expect(html).toContain("配置指南")
    expect(html.indexOf("配置指南")).toBeLessThan(html.indexOf('id="baiduOcrApiKey"'))
    expect(html).toContain("border-0")
  })

  it("does not overwrite an edited credential draft until the blur commit becomes the saved snapshot", () => {
    const saved = getEditableLlmConfigSnapshot(
      initialLlmConfig.apiKeys,
      initialLlmConfig.baiduOcr,
      initialLlmConfig.maxInputContextTokens ?? 204800,
    )
    const editing = getEditableLlmConfigSnapshot(
      initialLlmConfig.apiKeys,
      { ...initialLlmConfig.baiduOcr, apiKey: "editing-ak" },
      initialLlmConfig.maxInputContextTokens ?? 204800,
    )

    expect(shouldSyncIncomingLlmConfig(editing, saved)).toBe(false)
    expect(shouldSyncIncomingLlmConfig(editing, editing)).toBe(true)
  })
})
