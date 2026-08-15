import { describe, expect, it } from "vitest"
import {
  getFilePreviewExtractionAction,
  shouldShowFilePreviewExtraction,
  supportsFilePreviewExtraction,
} from "@/lib/file-preview-actions"

describe("file preview extraction actions", () => {
  it.each([
    "判决书.PDF",
    "合同.docx",
    "现场照片.jpg",
    "证据.JPEG",
    "截图.png",
  ])("supports extraction for %s", (filePath) => {
    expect(supportsFilePreviewExtraction(filePath)).toBe(true)
  })

  it.each([
    "旧合同.doc",
    "清单.xlsx",
    "录音.mp3",
    "说明.txt",
  ])("does not expose extraction for %s", (filePath) => {
    expect(supportsFilePreviewExtraction(filePath)).toBe(false)
  })

  it.each([
    ["/案件/张三诉李四/materials/判决书.pdf", "/案件/张三诉李四"],
    ["/案件/张三诉李四/materials/exports说明.docx", "/案件/张三诉李四"],
    ["/案件/张三诉李四/materials/exports/判决书.pdf", "/案件/张三诉李四"],
    ["/案件/张三诉李四/exports备份/证据.png", "/案件/张三诉李四"],
    ["/其他案件/exports/判决书.pdf", "/案件/张三诉李四"],
    ["判决书.pdf", undefined],
  ])("shows extraction for ordinary extractable file %s", (filePath, casePath) => {
    expect(shouldShowFilePreviewExtraction(filePath, casePath)).toBe(true)
  })

  it.each([
    ["/案件/张三诉李四/exports/判决书.pdf", "/案件/张三诉李四"],
    ["/案件/张三诉李四/exports/送达材料/附件.docx", "/案件/张三诉李四/"],
    ["C:\\Cases\\Demo\\exports\\证据.JPG", "c:\\cases\\demo"],
    ["D:\\案件\\测试\\EXPORTS\\截图.PNG", "d:\\案件\\测试"],
  ])("hides extraction for case export file %s", (filePath, casePath) => {
    expect(shouldShowFilePreviewExtraction(filePath, casePath)).toBe(false)
  })

  it("keeps unsupported files hidden outside exports", () => {
    expect(
      shouldShowFilePreviewExtraction("/案件/张三诉李四/materials/说明.txt", "/案件/张三诉李四"),
    ).toBe(false)
  })

  it("forces a rerun when an organized draft already exists", () => {
    expect(getFilePreviewExtractionAction(true)).toEqual({
      label: "重新提取",
      reuseExisting: false,
    })
  })

  it("keeps first extraction reusable when no organized draft exists", () => {
    expect(getFilePreviewExtractionAction(false)).toEqual({
      label: "提取正文",
      reuseExisting: true,
    })
  })
})
