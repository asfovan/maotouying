import { describe, expect, it } from "vitest"

import {
  buildFolderSkillWarningMessage,
  countFilesRecursive,
  FOLDER_SKILL_WARN_FILE_COUNT,
} from "@/hooks/use-run-skill"
import type { FileNode } from "@/types/case"

describe("use-run-skill helpers", () => {
  it("counts nested files inside a directory tree", () => {
    const node: FileNode = {
      name: "materials",
      path: "/cases/demo/materials",
      is_dir: true,
      children: [
        {
          name: "contracts",
          path: "/cases/demo/materials/contracts",
          is_dir: true,
          children: [
            {
              name: "合同.pdf",
              path: "/cases/demo/materials/contracts/合同.pdf",
              is_dir: false,
            },
            {
              name: "补充协议.pdf",
              path: "/cases/demo/materials/contracts/补充协议.pdf",
              is_dir: false,
            },
          ],
        },
        {
          name: "timeline.md",
          path: "/cases/demo/materials/timeline.md",
          is_dir: false,
        },
      ],
    }

    expect(countFilesRecursive(node)).toBe(3)
  })

  it("returns zero for directories whose children are not loaded yet", () => {
    const node: FileNode = {
      name: "materials",
      path: "/cases/demo/materials",
      is_dir: true,
    }

    expect(countFilesRecursive(node)).toBe(0)
  })

  it("keeps the warning threshold at 20 files", () => {
    expect(FOLDER_SKILL_WARN_FILE_COUNT).toBe(20)
  })

  it("builds a warning message that includes the file count and threshold", () => {
    expect(buildFolderSkillWarningMessage(26)).toBe(
      "当前文件夹包含 26 个文件，数量较多。文件过多会使 AI 处理时间显著增加，并可能超出上下文限制、降低分析准确度。建议精简至 20 个以内，或选择子文件夹分批处理。",
    )
  })
})
