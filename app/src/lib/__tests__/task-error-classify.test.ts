import { describe, expect, it } from "vitest"
import {
  classifyTaskError,
  isRetryableTaskError,
  type TaskErrorClassifyOptions,
} from "@/lib/task-error-classify"

const contractReviewOptions: TaskErrorClassifyOptions = {
  permissionDeniedCode: "WORKFLOW_NOT_AUTHORIZED",
}
const timelineOptions: TaskErrorClassifyOptions = {
  permissionDeniedCode: "TIMELINE_WRITE_DISABLED",
  fileNotFoundCode: "PATH_NOT_FOUND",
  unsupportedScopeCode: "UNSUPPORTED_SCOPE_PATH_COMBINATION",
}

describe("task-error-classify", () => {
  it("keeps INPUT_TOO_HEAVY-prefixed active OCR conflicts non-retryable", () => {
    const error = new Error(
      "INPUT_TOO_HEAVY: 当前正在执行证据册批量任务，不能重复发起 OCR。",
    )
    const codes = [
      classifyTaskError(error, contractReviewOptions),
      classifyTaskError(error, timelineOptions),
      classifyTaskError(error, contractReviewOptions),
    ]

    expect(codes).toEqual(["OCR_CONFLICT", "OCR_CONFLICT", "OCR_CONFLICT"])
    expect(codes.every((code) => !isRetryableTaskError(code))).toBe(true)
  })

  it.each([
    ["MEMBERSHIP_REQUIRED: vip", {}, "MEMBERSHIP_REQUIRED"],
    ["PERMISSION_DENIED: denied", contractReviewOptions, "WORKFLOW_NOT_AUTHORIZED"],
    ["PATH_OUT_OF_CASE: outside", {}, "PATH_OUT_OF_CASE"],
    ["FILE_NOT_FOUND: missing", timelineOptions, "PATH_NOT_FOUND"],
    ["UNSUPPORTED_FORMAT: doc", {}, "UNSUPPORTED_FORMAT"],
    ["UNSUPPORTED_SCOPE_PATH_COMBINATION: scope", timelineOptions, "UNSUPPORTED_SCOPE_PATH_COMBINATION"],
    ["provider unavailable", {}, "LLM_FAILURE"],
  ])("classifies %s", (message, options, expected) => {
    expect(classifyTaskError(new Error(message), options)).toBe(expected)
  })
})
