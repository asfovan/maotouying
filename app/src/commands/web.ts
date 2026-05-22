import { invoke } from "@tauri-apps/api/core"

export interface WebSearchHit {
  title: string
  url: string
  snippet: string
  published_at?: string
  media?: string
}

export interface WebSearchResult {
  query: string
  hits: WebSearchHit[]
  source: string
}

export async function glmWebSearch(
  apiKey: string,
  query: string,
  options: { maxResults?: number } = {},
): Promise<WebSearchResult> {
  return invoke<WebSearchResult>("glm_web_search", {
    apiKey,
    query,
    maxResults: options.maxResults,
  })
}
