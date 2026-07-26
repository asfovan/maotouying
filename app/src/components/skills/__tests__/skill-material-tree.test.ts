import { describe, expect, it } from "vitest"
import { filterSkillMaterialTree } from "@/components/skills/skill-material-tree"
import type { FileNode } from "@/types/case"

const fileTree: FileNode[] = [
  {
    name: "materials",
    path: "/cases/demo/materials",
    is_dir: true,
    children: [
      {
        name: "合同.pdf",
        path: "/cases/demo/materials/合同.pdf",
        is_dir: false,
      },
      {
        name: "合同材料",
        path: "/cases/demo/materials/合同材料",
        is_dir: true,
        children: [
          {
            name: "补充协议.docx",
            path: "/cases/demo/materials/合同材料/补充协议.docx",
            is_dir: false,
          },
        ],
      },
    ],
  },
  {
    name: "案件说明.md",
    path: "/cases/demo/案件说明.md",
    is_dir: false,
  },
]

describe("filterSkillMaterialTree", () => {
  it("recursively removes files for folder-only skills", () => {
    expect(filterSkillMaterialTree(fileTree, "directory")).toEqual([
      {
        name: "materials",
        path: "/cases/demo/materials",
        is_dir: true,
        children: [
          {
            name: "合同材料",
            path: "/cases/demo/materials/合同材料",
            is_dir: true,
            children: [],
          },
        ],
      },
    ])
  })

  it("keeps the complete tree for file skills", () => {
    expect(filterSkillMaterialTree(fileTree, "file")).toBe(fileTree)
  })
})
