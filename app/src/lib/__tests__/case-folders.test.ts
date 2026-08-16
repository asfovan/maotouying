import { describe, expect, it } from "vitest"
import { isOcrPreprocessingCasePathAllowed } from "@/lib/case-folders"

describe("isOcrPreprocessingCasePathAllowed", () => {
  it.each([
    "",
    "materials",
    "materials/contracts/2024",
    "evidence",
    "evidence/photos/originals",
    "timeline",
    "timeline/hearings/first-instance",
    "custom",
    "custom/drafts/archive",
    "incoming.pdf",
  ])(
    "allows the case-relative path %s",
    (relativePath) => {
      expect(isOcrPreprocessingCasePathAllowed(relativePath)).toBe(true)
    },
  )

  it.each([
    "drafts",
    "drafts/materials",
    "drafts/contract.pdf",
    "notes",
    "notes/evidence",
    "exports",
    "exports/result.pdf",
  ])("rejects the excluded path %s", (relativePath) => {
    expect(isOcrPreprocessingCasePathAllowed(relativePath)).toBe(false)
  })

  it("rejects paths that cannot be resolved relative to the current case", () => {
    expect(isOcrPreprocessingCasePathAllowed(null)).toBe(false)
    expect(isOcrPreprocessingCasePathAllowed(undefined)).toBe(false)
  })
})
