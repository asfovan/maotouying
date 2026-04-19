import { afterEach, describe, expect, it } from "vitest"

import { getLlmConfigForOcr } from "@/hooks/use-llm-config-for-ocr"
import { useAppStore } from "@/stores/app-store"

const originalState = useAppStore.getState().llmConfig

describe("getLlmConfigForOcr", () => {
  afterEach(() => {
    useAppStore.setState({ llmConfig: originalState })
  })

  it("maps minimax config to the OpenAI-compatible base URL", () => {
    useAppStore.setState({
      llmConfig: {
        provider: "minimax",
        apiKey: "mini-key",
        model: "MiniMax-M2.7",
        customEndpoint: "",
        maxContextSize: 204800,
      },
    })

    expect(getLlmConfigForOcr()).toEqual({
      baseUrl: "https://api.minimax.io/v1",
      apiKey: "mini-key",
      model: "MiniMax-M2.7",
    })
  })

  it("uses the custom endpoint when provider is custom", () => {
    useAppStore.setState({
      llmConfig: {
        provider: "custom",
        apiKey: "custom-key",
        model: "gpt-5.4",
        customEndpoint: "https://api.example.com/v1",
        maxContextSize: 204800,
      },
    })

    expect(getLlmConfigForOcr()).toEqual({
      baseUrl: "https://api.example.com/v1",
      apiKey: "custom-key",
      model: "gpt-5.4",
    })
  })

  it("returns undefined when the custom endpoint is missing", () => {
    useAppStore.setState({
      llmConfig: {
        provider: "custom",
        apiKey: "custom-key",
        model: "gpt-5.4",
        customEndpoint: "  ",
        maxContextSize: 204800,
      },
    })

    expect(getLlmConfigForOcr()).toBeUndefined()
  })
})
