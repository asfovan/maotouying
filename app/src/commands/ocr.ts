import { invoke } from "@tauri-apps/api/core"

export interface OcrDirectoryStatsResult {
  totalFiles: number
  incrementalFiles: number
  cachedFiles: number
  staleCacheFiles: number
  durationMs: number
}

export interface ScanOcrDirectoryStatsOptions {
  ocrBackends?: string[]
  ocrModel?: string
}

export async function scanOcrDirectoryStats(
  casePath: string,
  targetDir: string,
  options: ScanOcrDirectoryStatsOptions = {},
): Promise<OcrDirectoryStatsResult> {
  return invoke<OcrDirectoryStatsResult>("scan_ocr_directory_stats", {
    casePath,
    targetDir,
    ocrBackends: options.ocrBackends,
    ocrModel: options.ocrModel,
  })
}
