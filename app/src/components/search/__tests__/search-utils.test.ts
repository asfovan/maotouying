import { describe, expect, it } from "vitest"
import {
  buildSearchDirectoryTree,
  collectSearchDirectoryPaths,
  createSearchSubmission,
  findSearchDirectoryAncestorKeys,
  formatSearchDirectoryLabel,
  haveSearchConditionsChanged,
  isLatestSearchRequest,
} from "@/components/search/search-utils"
import type { FileNode } from "@/types/case"

const casePath = "E:/cases/demo"
const fileTree: FileNode[] = [
  {
    name: "materials",
    path: `${casePath}/materials`,
    is_dir: true,
    children: [
      {
        name: "contracts",
        path: `${casePath}/materials/contracts`,
        is_dir: true,
        children: [
          {
            name: "合同.pdf",
            path: `${casePath}/materials/contracts/合同.pdf`,
            is_dir: false,
          },
        ],
      },
    ],
  },
  {
    name: "drafts",
    path: `${casePath}/drafts`,
    is_dir: true,
    children: [],
  },
]

describe("search directory helpers", () => {
  it("builds a directory-only tree from the case file tree", () => {
    const tree = buildSearchDirectoryTree(casePath, fileTree)

    expect(tree.map((node) => node.name)).toEqual(["drafts", "materials"])
    expect(tree[1]?.children[0]?.relativePath).toBe("materials/contracts")
    expect(collectSearchDirectoryPaths(tree)).toContain(`${casePath}/materials/contracts`)
    expect(findSearchDirectoryAncestorKeys(tree, `${casePath}/materials/contracts`)).toEqual([
      `${casePath}/materials`,
    ])
  })

  it("converts root and nested absolute directories to FTS relative prefixes", () => {
    expect(createSearchSubmission(casePath, "  违约责任  ", casePath)).toEqual({
      query: "违约责任",
      directory: casePath,
      relativeFilter: "",
    })
    expect(createSearchSubmission(casePath, "付款", `${casePath}\\materials\\contracts`)).toEqual({
      query: "付款",
      directory: `${casePath}/materials/contracts`,
      relativeFilter: "materials/contracts/",
    })
  })

  it("detects changed query or directory while ignoring outer query whitespace", () => {
    const submission = createSearchSubmission(casePath, "付款", `${casePath}/materials`)

    expect(haveSearchConditionsChanged(
      submission,
      casePath,
      " 付款 ",
      `${casePath}/materials`,
    )).toBe(false)
    expect(haveSearchConditionsChanged(
      submission,
      casePath,
      "付款日期",
      `${casePath}/materials`,
    )).toBe(true)
    expect(haveSearchConditionsChanged(
      submission,
      casePath,
      "付款",
      `${casePath}/drafts`,
    )).toBe(true)
  })

  it("formats case-relative labels without exposing the absolute case path", () => {
    expect(formatSearchDirectoryLabel(casePath, casePath)).toBe("全部")
    expect(formatSearchDirectoryLabel(casePath, `${casePath}/materials/contracts`)).toBe(
      "materials/contracts/",
    )
  })

  it("rejects stale responses and responses from a previous case", () => {
    expect(isLatestSearchRequest(3, 3, casePath, casePath)).toBe(true)
    expect(isLatestSearchRequest(2, 3, casePath, casePath)).toBe(false)
    expect(isLatestSearchRequest(3, 3, casePath, "E:/cases/other")).toBe(false)
  })
})
