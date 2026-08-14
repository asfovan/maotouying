import { invoke } from "@tauri-apps/api/core"
import type { FileFingerprint } from "@/commands/fs"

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

export interface OcrCacheExpectation {
  ocrBackends?: string[]
  ocrModel?: string
}

export interface OcrCacheFilterFile {
  absolutePath: string
}

export interface OcrCacheEntryResult {
  absoluteCachePath: string | null
  absoluteMetadataPath: string | null
  relativeSourcePath: string
  absoluteSourcePath: string
}

export async function readOcrCacheText(
  casePath: string,
  absoluteFilePath: string,
  expectation: OcrCacheExpectation = {},
): Promise<string | null> {
  return invoke<string | null>("read_ocr_cache_text", {
    casePath,
    absoluteFilePath,
    ocrBackends: expectation.ocrBackends,
    ocrModel: expectation.ocrModel,
  })
}

export async function filterUncachedOcrFiles(
  casePath: string,
  files: OcrCacheFilterFile[],
  expectation: OcrCacheExpectation = {},
): Promise<string[]> {
  return invoke<string[]>("filter_uncached_ocr_files", {
    casePath,
    files,
    ocrBackends: expectation.ocrBackends,
    ocrModel: expectation.ocrModel,
  })
}

export async function writeOcrCacheText(options: {
  casePath: string
  absoluteFilePath: string
  text: string
  expectedFingerprint: FileFingerprint
  extractorKind: "native" | "ocr"
  ocrBackends?: string[]
}): Promise<void> {
  return invoke<void>("write_ocr_cache_text", options)
}

export async function listOcrCacheEntries(casePath: string): Promise<OcrCacheEntryResult[]> {
  return invoke<OcrCacheEntryResult[]>("list_ocr_cache_entries", { casePath })
}
