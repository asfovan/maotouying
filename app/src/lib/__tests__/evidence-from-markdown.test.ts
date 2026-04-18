import { describe, expect, it } from "vitest"
import { parseEvidenceFromMarkdown } from "@/lib/evidence-from-markdown"
import evidenceFixture from "@/lib/__tests__/fixtures/build-evidence-index.md?raw"

describe("evidence-from-markdown", () => {
  it("parses build_evidence_index output fixtures", () => {
    const result = parseEvidenceFromMarkdown(evidenceFixture)

    expect(result.warnings).toEqual([])
    expect(result.evidences).toHaveLength(2)
    expect(result.evidences[1]?.path).toBe("materials/evidence/wechat-chat.png")
    expect(result.evidences[1]?.type).toBe("电子数据")
  })

  it("falls back invalid evidence types to 其他", () => {
    const result = parseEvidenceFromMarkdown(`
| 序号 | 证据名称 | 证据类型 | 文件路径 | 证明内容 | 来源/出处 |
| --- | --- | --- | --- | --- | --- |
| 1 | 视频 | 奇怪类型 | materials/evidence/video.mp4 | 证明交付过程 | 自行录制 |
`)

    expect(result.evidences[0]?.type).toBe("其他")
    expect(result.warnings[0]).toContain("已归为“其他”")
  })
})
