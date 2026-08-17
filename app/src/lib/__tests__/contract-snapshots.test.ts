import { describe, expect, it } from "vitest"
import contractSnapshots from "../../../contract-snapshots.json"
import { CASE_SYSTEM_DIRS } from "@/commands/fs"
import {
  DOCUMENT_READ_PROGRESS_FIELD_NAMES,
  serializeOcrConfig,
} from "@/commands/documents"
import type { OcrConfig } from "@/hooks/use-llm-config-for-ocr"
import {
  LEGACY_OFFICE_EXTENSIONS,
  RUST_ERROR_CODES,
} from "@/lib/app-error"
import {
  IMAGE_OCR_EXTENSIONS,
  NATIVE_PARSE_EXTENSIONS,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-read-strategy"
import { CHAT_PDF_OCR_TIMEOUT_MS } from "@/lib/ai-tools/read-file"
import { BATCH_FILE_SIZE_LIMIT } from "@/lib/ai-tools/run-batch-analysis"
import {
  BAIDU_OCR_MODES,
  getBaiduOcrBackendId,
  getBaiduOcrCompatibilityBackendId,
} from "@/lib/ocr-providers"
import {
  ALL_PROVIDER_IDS,
  getProvider,
  OCR_API_URL,
  OCR_MODEL,
} from "@/lib/zhenguo-models"

function sorted(values: Iterable<string>) {
  return [...values].sort()
}

function collectKeys(value: unknown, output = new Set<string>()): Set<string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return output
  for (const [key, nested] of Object.entries(value)) {
    output.add(key)
    collectKeys(nested, output)
  }
  return output
}

describe("cross-language contract snapshots", () => {
  it("keeps Rust error codes and mirrored extension sets aligned", () => {
    expect(sorted(RUST_ERROR_CODES)).toEqual(sorted(contractSnapshots.rustErrorCodes))
    expect(sorted(LEGACY_OFFICE_EXTENSIONS)).toEqual(sorted(contractSnapshots.extensions.legacyOffice))
    expect(sorted(IMAGE_OCR_EXTENSIONS)).toEqual(sorted(contractSnapshots.extensions.ocrImages))
    expect(sorted(NATIVE_PARSE_EXTENSIONS)).toEqual(sorted(contractSnapshots.extensions.nativeParse))
    expect(sorted(UNIFIED_DOCUMENT_READ_EXTENSIONS)).toEqual(
      sorted(contractSnapshots.extensions.unifiedDocumentRead),
    )
  })

  it("keeps case directories, provider URLs and OCR identifiers aligned", () => {
    expect(sorted([...CASE_SYSTEM_DIRS, ".zhenguo"])).toEqual(
      sorted(contractSnapshots.caseSystemDirectories),
    )
    const providerPrefixes = new Set(ALL_PROVIDER_IDS.map((providerId) => (
      `${new URL(getProvider(providerId).baseUrl).origin}/`
    )))
    expect(sorted(providerPrefixes)).toEqual(sorted(contractSnapshots.llmAllowedPrefixes))
    expect({ apiUrl: OCR_API_URL, model: OCR_MODEL }).toEqual({
      apiUrl: contractSnapshots.glmOcr.apiUrl,
      model: contractSnapshots.glmOcr.model,
    })
    expect(contractSnapshots.glmOcr.maxConcurrency).toBe(2)
    expect(CHAT_PDF_OCR_TIMEOUT_MS).toBe(contractSnapshots.ocrTimeouts.chatTimeoutMs)
    expect(CHAT_PDF_OCR_TIMEOUT_MS).toBeGreaterThanOrEqual(
      (contractSnapshots.ocrTimeouts.rustWindowRetryBudgetSeconds + 30) * 1_000,
    )
    expect(BATCH_FILE_SIZE_LIMIT).toBe(contractSnapshots.fileSizeLimits.batchFileSizeLimit)
    expect(BATCH_FILE_SIZE_LIMIT).toBe(contractSnapshots.fileSizeLimits.rustPdfMaxBytes)

    expect(BAIDU_OCR_MODES.map((mode) => ({
      id: mode.id,
      backendId: getBaiduOcrBackendId(mode.id),
      compatibilityBackendId: getBaiduOcrCompatibilityBackendId(mode.id),
      maxBytes: mode.maxBytes,
    }))).toEqual(contractSnapshots.baiduOcrModes)
    for (const mode of BAIDU_OCR_MODES) {
      expect(mode.description).toContain(`${mode.maxBytes / (1024 * 1024)} MB`)
    }
  })

  it("keeps the OCR IPC snake_case serialization fields explicit", () => {
    const serialized = serializeOcrConfig({
      acceptedBackends: ["glm:glm-ocr", "baidu:document_parse"],
      glm: {
        engine: "glm",
        apiUrl: OCR_API_URL,
        apiKey: "test-key",
        model: OCR_MODEL,
      },
      baidu: {
        apiKey: "baidu-key",
        secretKey: "baidu-secret",
        mode: "document_parse",
      },
    } as OcrConfig)

    expect(sorted(collectKeys(serialized))).toEqual(sorted(contractSnapshots.ocrConfigFieldNames))
    expect(sorted(DOCUMENT_READ_PROGRESS_FIELD_NAMES)).toEqual(
      sorted(contractSnapshots.documentReadProgressFieldNames),
    )
  })
})
