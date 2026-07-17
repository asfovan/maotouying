import { afterEach, describe, expect, it } from "vitest"

import {
  getLlmConfigForOcr,
  getOcrAvailability,
} from "@/hooks/use-llm-config-for-ocr"
import { useAppStore } from "@/stores/app-store"
import { OCR_API_URL, OCR_MODEL } from "@/lib/zhenguo-models"

const originalState = useAppStore.getState().llmConfig

afterEach(() => {
  useAppStore.setState({ llmConfig: originalState })
})

describe("OCR config helpers", () => {
  it("requires either GLM or a complete Baidu credential pair", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        apiKeys: {
          ...originalState.apiKeys,
          openai: "sk-chat",
          glm: " ",
        },
      },
    })

    expect(getLlmConfigForOcr()).toBeUndefined()
    expect(getOcrAvailability()).toEqual({
      engine: "disabled",
      message: "请在 LLM 设置中配置 GLM API Key，或完整填写百度 OCR AK/SK。",
    })
  })

  it("returns GLM OCR config using the shared GLM key", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        apiKeys: {
          ...originalState.apiKeys,
          openai: "sk-chat",
          glm: "sk-glm",
        },
        ocrApiUrl: OCR_API_URL,
        ocrModel: OCR_MODEL,
      },
    })

    expect(getLlmConfigForOcr()).toEqual({
      glm: {
        engine: "glm",
        apiUrl: OCR_API_URL,
        apiKey: "sk-glm",
        model: OCR_MODEL,
      },
      acceptedBackends: ["glm:glm-ocr", "baidu:document_parse"],
    })
    expect(getOcrAvailability()).toEqual({
      engine: "glm",
      config: {
        glm: {
          engine: "glm",
          apiUrl: OCR_API_URL,
          apiKey: "sk-glm",
          model: OCR_MODEL,
        },
        acceptedBackends: ["glm:glm-ocr", "baidu:document_parse"],
      },
    })
  })

  it("allows Baidu OCR without a GLM key", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        apiKeys: {
          ...originalState.apiKeys,
          glm: "",
        },
        baiduOcr: {
          apiKey: "baidu-ak",
          secretKey: "baidu-sk",
          mode: "office_document",
        },
      },
    })

    expect(getOcrAvailability()).toEqual({
      engine: "baidu",
      config: {
        baidu: {
          engine: "baidu",
          apiKey: "baidu-ak",
          secretKey: "baidu-sk",
          mode: "office_document",
        },
        acceptedBackends: [
          "glm:glm-ocr",
          "baidu:office_document",
          "baidu:office_document+document_parse",
        ],
      },
    })
  })

  it("orders GLM before the selected Baidu fallback", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        apiKeys: {
          ...originalState.apiKeys,
          glm: "sk-glm",
        },
        baiduOcr: {
          apiKey: "baidu-ak",
          secretKey: "baidu-sk",
          mode: "accurate_basic",
        },
      },
    })

    expect(getOcrAvailability()).toMatchObject({
      engine: "glm_baidu",
      config: {
        glm: { engine: "glm", apiKey: "sk-glm" },
        baidu: { engine: "baidu", mode: "accurate_basic" },
        acceptedBackends: [
          "glm:glm-ocr",
          "baidu:accurate_basic",
          "baidu:accurate_basic+document_parse",
        ],
      },
    })
  })

  it("does not enable a partially configured Baidu fallback", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        apiKeys: {
          ...originalState.apiKeys,
          glm: "sk-glm",
        },
        baiduOcr: {
          apiKey: "baidu-ak",
          secretKey: "",
          mode: "document_parse",
        },
      },
    })

    expect(getOcrAvailability()).toMatchObject({
      engine: "glm",
      message: "百度 OCR AK/SK 未填写完整，当前仅使用 GLM-OCR。",
      config: {
        glm: { apiKey: "sk-glm" },
      },
    })
    expect(getOcrAvailability().config?.baidu).toBeUndefined()
  })
})
