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
  it("requires the GLM API key", () => {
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
      engine: "glm",
      message: "请先在 LLM 设置中填写 GLM API Key。",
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
      engine: "glm",
      apiUrl: OCR_API_URL,
      apiKey: "sk-glm",
      model: OCR_MODEL,
    })
    expect(getOcrAvailability()).toEqual({
      engine: "glm",
      config: {
        engine: "glm",
        apiUrl: OCR_API_URL,
        apiKey: "sk-glm",
        model: OCR_MODEL,
      },
    })
  })
})
