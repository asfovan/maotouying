import { describe, expect, it } from "vitest"
import {
  buildCaseFileIndex,
  parseInlineCodeFileReference,
  resolveCaseFilePath,
} from "@/lib/case-file-reference"
import type { FileNode } from "@/types/case"

const CASE = "/cases/案件一"

function file(path: string): FileNode {
  return { name: path.split("/").pop()!, path: `${CASE}/${path}`, is_dir: false }
}

function dir(path: string, children: FileNode[]): FileNode {
  return { name: path.split("/").pop()!, path: `${CASE}/${path}`, is_dir: true, children }
}

const TREE: FileNode[] = [
  dir("drafts", [file("drafts/起诉状.md"), file("drafts/脱敏版.docx")]),
  dir("materials", [
    dir("materials/证据", [file("materials/证据/合同一.pdf")]),
    file("materials/重名.md"),
  ]),
  dir("timeline", [file("timeline/重名.md")]),
]

const index = buildCaseFileIndex(TREE)

function parse(raw: string) {
  return parseInlineCodeFileReference(raw, { casePath: CASE, index })
}

describe("案件文档索引", () => {
  it("同一棵树重复构建时复用缓存", () => {
    expect(buildCaseFileIndex(TREE)).toBe(index)
  })
})

describe("行内代码路径识别", () => {
  it("识别案件内真实存在的相对路径", () => {
    expect(parse("drafts/起诉状.md")).toEqual({
      path: "drafts/起诉状.md",
      absolutePath: `${CASE}/drafts/起诉状.md`,
    })
    expect(parse("materials/证据/合同一.pdf")?.path).toBe("materials/证据/合同一.pdf")
  })

  it("接受反斜杠、./ 前缀、@ 提及、行号区间和锚点", () => {
    expect(parse("drafts\\脱敏版.docx")?.path).toBe("drafts/脱敏版.docx")
    expect(parse("./drafts/起诉状.md")?.path).toBe("drafts/起诉状.md")
    expect(parse("@drafts/起诉状.md")?.path).toBe("drafts/起诉状.md")
    expect(parse("drafts/起诉状.md:12-40")?.path).toBe("drafts/起诉状.md")
    expect(parse("drafts/起诉状.md#结论")?.path).toBe("drafts/起诉状.md")
  })

  it("裸文件名唯一时解析，重名时不解析", () => {
    expect(parse("起诉状.md")?.path).toBe("drafts/起诉状.md")
    expect(parse("重名.md")).toBeNull()
  })

  it("拒绝命令、代码和表达式", () => {
    expect(parse("npm run build")).toBeNull()
    expect(parse("const x = 1")).toBeNull()
    expect(parse("--out=drafts/起诉状.md")).toBeNull()
    expect(parse("rm(drafts/起诉状.md)")).toBeNull()
  })

  it("拒绝 URL 和其他 scheme", () => {
    expect(parse("https://example.com/a.pdf")).toBeNull()
    expect(parse("mailto:a@b.com")).toBeNull()
  })

  it("拒绝无扩展名、扩展名不在名单、以及案件里不存在的路径", () => {
    expect(parse("README")).toBeNull()
    expect(parse("drafts/起诉状.bin")).toBeNull()
    expect(parse("package.json")).toBeNull()
    expect(parse("drafts/不存在.md")).toBeNull()
  })

  it("拒绝越出案件目录的绝对路径", () => {
    expect(parse("/etc/passwd.md")).toBeNull()
    expect(parse("drafts/../../外部.md")).toBeNull()
  })

  it("没有打开案件时一律不识别", () => {
    expect(parseInlineCodeFileReference("drafts/起诉状.md", { casePath: null, index })).toBeNull()
  })
})

describe("卡片用的路径解析（不查索引）", () => {
  it("相对和绝对都接受", () => {
    expect(resolveCaseFilePath("drafts/起诉状.md", CASE)?.absolutePath)
      .toBe(`${CASE}/drafts/起诉状.md`)
    expect(resolveCaseFilePath(`${CASE}/drafts/起诉状.md`, CASE)?.path)
      .toBe("drafts/起诉状.md")
  })

  it("不存在于文件树的点开头文件仍可解析（案件记忆）", () => {
    expect(resolveCaseFilePath(".zhenguo/memory.md", CASE)?.path).toBe(".zhenguo/memory.md")
  })

  it("越出案件、空值、案件根本身都返回 null", () => {
    expect(resolveCaseFilePath("/tmp/外部.md", CASE)).toBeNull()
    expect(resolveCaseFilePath("文档脱敏补丁", null)).toBeNull()
    expect(resolveCaseFilePath(CASE, CASE)).toBeNull()
  })
})
