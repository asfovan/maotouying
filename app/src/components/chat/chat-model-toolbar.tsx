import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import type { LlmConfig } from "@/stores/app-store"

interface ChatModelToolbarProps {
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
}

export function ChatModelToolbar({ config, onChange }: ChatModelToolbarProps) {
  return (
    <LlmModelSelector
      className="mt-2 border-t pt-2"
      config={config}
      onChange={onChange}
    />
  )
}
