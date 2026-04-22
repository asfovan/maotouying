import { invoke } from "@tauri-apps/api/core"

export interface FtsChunkMatch {
  file_path: string
  chunk_index: number
  snippet: string
  rank: number
}

export interface FtsSearchResult {
  matches: FtsChunkMatch[]
  total: number
  truncated: boolean
}

export interface FtsIndexStatus {
  total_files: number
  indexed_files: number
  needs_ocr: number
  last_indexed: number | null
}

export interface FtsIndexStats {
  indexed_files: number
  skipped_unchanged: number
  needs_ocr: number
  failed: number
  duration_ms: number
}

export function ftsSearch(
  casePath: string,
  query: string,
  folderFilter?: string,
  limit?: number,
) {
  return invoke<FtsSearchResult>("fts_search", {
    casePath,
    query,
    folderFilter: folderFilter ?? null,
    limit: limit ?? 50,
  })
}

export function ftsGetIndexStatus(casePath: string) {
  return invoke<FtsIndexStatus>("fts_get_index_status", { casePath })
}

export function ftsIndexCase(casePath: string) {
  return invoke<FtsIndexStats>("fts_index_case", { casePath })
}

export function ftsIndexFile(casePath: string, filePath: string) {
  return invoke<void>("fts_index_file", { casePath, filePath })
}
