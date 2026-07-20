import { describe, expect, it } from "vitest"
import { getFileTypeIconKind } from "@/components/ui/file-type-icon"

describe("file type icon mapping", () => {
  it.each([
    ["判决书.PDF", "pdf"],
    ["代理词.docx", "word"],
    ["赔偿清单.xlsx", "spreadsheet"],
    ["庭审汇报.pptx", "presentation"],
    ["现场照片.JPEG", "image"],
    ["材料.unknown", "generic"],
  ] as const)("maps %s to %s", (filePath, expected) => {
    expect(getFileTypeIconKind(filePath)).toBe(expected)
  })
})
