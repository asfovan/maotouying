import { describe, expect, it } from "vitest"
import {
  countFilesInTree,
  getImportedDirectoryDestination,
  getImportTargetLabel,
  MATERIALS_ROOT_AUTO_COLLAPSE_THRESHOLD,
  shouldAutoExpandTreeNode,
} from "@/lib/material-import"
import type { FileNode } from "@/types/case"

describe("material-import helpers", () => {
  it("counts nested files in a selected directory", () => {
    const tree: FileNode[] = [
      {
        name: "合同组",
        path: "/imports/合同组",
        is_dir: true,
        children: [
          { name: "合同.pdf", path: "/imports/合同组/合同.pdf", is_dir: false },
          {
            name: "附件",
            path: "/imports/合同组/附件",
            is_dir: true,
            children: [
              { name: "付款凭证.jpg", path: "/imports/合同组/附件/付款凭证.jpg", is_dir: false },
            ],
          },
        ],
      },
    ]

    expect(countFilesInTree(tree)).toBe(2)
  })

  it("builds the imported directory destination under the selected target root", () => {
    expect(getImportedDirectoryDestination("/cases/demo", "evidence", "/imports/证据材料"))
      .toBe("/cases/demo/evidence/证据材料")
  })

  it("returns the display label for the selected import target", () => {
    expect(getImportTargetLabel("materials")).toBe("原始材料")
    expect(getImportTargetLabel("evidence")).toBe("证据材料")
  })

  it("collapses the materials root by default when it has more than ten visible rows", () => {
    const children: FileNode[] = Array.from(
      { length: MATERIALS_ROOT_AUTO_COLLAPSE_THRESHOLD + 1 },
      (_, index) => ({
        name: `文件-${index + 1}.pdf`,
        path: `/cases/demo/materials/文件-${index + 1}.pdf`,
        is_dir: false,
      }),
    )

    expect(
      shouldAutoExpandTreeNode({
        activeView: "materials",
        depth: 0,
        node: {
          name: "materials",
          path: "/cases/demo/materials",
          is_dir: true,
          children,
        },
      }),
    ).toBe(false)
  })

  it("keeps other top-level folders expanded in the materials view", () => {
    expect(
      shouldAutoExpandTreeNode({
        activeView: "materials",
        depth: 0,
        node: {
          name: "evidence",
          path: "/cases/demo/evidence",
          is_dir: true,
          children: [],
        },
      }),
    ).toBe(true)
  })

  it("also collapses other top-level folders in the materials view when they exceed ten rows", () => {
    const children: FileNode[] = Array.from(
      { length: MATERIALS_ROOT_AUTO_COLLAPSE_THRESHOLD + 1 },
      (_, index) => ({
        name: `证据-${index + 1}.pdf`,
        path: `/cases/demo/evidence/证据-${index + 1}.pdf`,
        is_dir: false,
      }),
    )

    expect(
      shouldAutoExpandTreeNode({
        activeView: "materials",
        depth: 0,
        node: {
          name: "evidence",
          path: "/cases/demo/evidence",
          is_dir: true,
          children,
        },
      }),
    ).toBe(false)
  })
})
