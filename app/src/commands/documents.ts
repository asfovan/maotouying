import { invoke } from "@tauri-apps/api/core"

export interface LlmConfigForOcr {
  baseUrl: string
  apiKey: string
  model: string
}

export interface DocumentReadResult {
  markdown: string
  usedOcr: boolean
}

export async function readDocumentAsMarkdown(
  path: string,
  llmConfig?: LlmConfigForOcr,
): Promise<DocumentReadResult> {
  return invoke<DocumentReadResult>("read_document_as_markdown", {
    path,
    llmConfig: llmConfig
      ? {
          base_url: llmConfig.baseUrl,
          api_key: llmConfig.apiKey,
          model: llmConfig.model,
        }
      : null,
  })
}
