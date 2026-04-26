import { afterEach, describe, expect, it } from "vitest"

import {
  getLlmConfigForOcr,
  getOcrAvailability,
} from "@/hooks/use-llm-config-for-ocr"
import { useAppStore } from "@/stores/app-store"

const originalState = useAppStore.getState().llmConfig

afterEach(() => {
  useAppStore.setState({ llmConfig: originalState })
})

describe("OCR config helpers", () => {
  it("returns unavailable when OCR engine is disabled", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        ocrEngine: "disabled",
      },
    })

    expect(getLlmConfigForOcr()).toBeUndefined()
    expect(getOcrAvailability()).toEqual({
      engine: "disabled",
      message: "当前未启用 OCR 引擎。PDF / DOCX / 图片不会调用 OCR。",
    })
  })

  it("returns GLM OCR config when the engine is configured", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        ocrEngine: "glm",
        ocrApiUrl: "https://api.example.com/layout_parsing",
        ocrApiKey: "glm-key",
        ocrModel: "glm-ocr",
      },
    })

    expect(getLlmConfigForOcr()).toEqual({
      engine: "glm",
      apiUrl: "https://api.example.com/layout_parsing",
      apiKey: "glm-key",
      model: "glm-ocr",
    })
    expect(getOcrAvailability()).toEqual({
      engine: "glm",
      config: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "glm-key",
        model: "glm-ocr",
      },
    })
  })

  it("requires API URL when GLM OCR is enabled", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        ocrEngine: "glm",
        ocrApiUrl: "  ",
        ocrApiKey: "glm-key",
        ocrModel: "glm-ocr",
      },
    })

    expect(getLlmConfigForOcr()).toBeUndefined()
    expect(getOcrAvailability()).toEqual({
      engine: "glm",
      message: "请先在设置中填写 GLM-OCR API 地址。",
    })
  })

  it("requires API key when GLM OCR is enabled", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        ocrEngine: "glm",
        ocrApiUrl: "https://api.example.com/layout_parsing",
        ocrApiKey: " ",
        ocrModel: "glm-ocr",
      },
    })

    expect(getLlmConfigForOcr()).toBeUndefined()
    expect(getOcrAvailability()).toEqual({
      engine: "glm",
      message: "请先在设置中填写 GLM-OCR API Key。",
    })
  })
})
