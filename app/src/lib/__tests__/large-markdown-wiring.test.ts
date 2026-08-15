import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// 接线守卫：上一版的降级只接在 MarkdownEditor 上，而整理稿（唯一会产生超大
// 文档的入口）走的是 DraftEditor，导致降级对真实场景完全不生效；MarkdownEditor
// 那边又把复杂度计算写成 `!isEditing` 才算，一进编辑模式就绕过。
// 这里直接对源码断言，因为 vitest 跑在 node 环境、无法挂载这两个编辑器。
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf-8")

describe("large markdown downgrade wiring", () => {
  const editors = [
    ["MarkdownEditor", "components/editor/markdown-editor.tsx"],
    ["DraftEditor", "components/draft/draft-editor.tsx"],
  ] as const

  for (const [name, path] of editors) {
    it(`${name} routes oversized markdown to the read-only preview`, () => {
      const source = read(path)

      expect(source).toContain("useLargeMarkdownGuard")
      expect(source).toContain("LargeMarkdownPreview")
      // 降级必须排在编辑态分支之前，否则编辑模式会绕过它
      const downgradeAt = source.indexOf("isOversizedMarkdown && markdownComplexity ? (")
      const editingAt = source.indexOf(") : isEditing ? (")
      expect(downgradeAt).toBeGreaterThan(-1)
      expect(editingAt).toBeGreaterThan(-1)
      expect(downgradeAt).toBeLessThan(editingAt)
    })
  }

  it("keeps the guard independent of editing state", () => {
    const hook = read("hooks/use-large-markdown-guard.ts")

    expect(hook).not.toContain("isEditing")
  })

  it("memoizes loaded chunks so a parent re-render does not re-parse them", () => {
    // 没有这层 memo 时，展开/折叠侧边栏这类与文档无关的重渲染，都会让当前
    // 三块（约 4,500 节点）整个重新解析——实测单次 228 ms。
    const source = read("components/markdown/large-markdown-preview.tsx")

    expect(source).toContain("memo(function PreviewChunkBody")
    // 渲染分块必须走 memo 包装，不能再直接用裸的 renderer
    expect(source).toContain("<PreviewChunkBody content={chunk.content} />")
    expect(source).not.toContain("<MarkdownContentRenderer content={chunk.content} />")
  })
})
