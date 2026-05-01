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
  it("requires the unified API key", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        apiKey: " ",
      },
    })

    expect(getLlmConfigForOcr()).toBeUndefined()
    expect(getOcrAvailability()).toEqual({
      engine: "glm",
      message: "请先在 LLM 设置中填写 API Key，OCR 将自动使用同一 Key。",
    })
  })

  it("returns GLM OCR config from the unified API key", () => {
    useAppStore.setState({
      llmConfig: {
        ...originalState,
        apiKey: "sk-unified",
      },
    })

    expect(getLlmConfigForOcr()).toEqual({
      engine: "glm",
      apiUrl: OCR_API_URL,
      apiKey: "sk-unified",
      model: OCR_MODEL,
    })
    expect(getOcrAvailability()).toEqual({
      engine: "glm",
      config: {
        engine: "glm",
        apiUrl: OCR_API_URL,
        apiKey: "sk-unified",
        model: OCR_MODEL,
      },
    })
  })
})
