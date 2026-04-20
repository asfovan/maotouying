import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}))

import { appendToTimeline, normalizeTimelineMarkdown, writeTimeline } from "@/lib/timeline-store"

describe("timeline-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("normalizes unordered list markers to hyphens", () => {
    expect(
      normalizeTimelineMarkdown(`
# 2026年
## 1月
### 1月4日
* 买卖合同签订
  + 首付款已支付
- 催告函已发出
`.trim()),
    ).toBe(`
# 2026年
## 1月
### 1月4日
- 买卖合同签订
  - 首付款已支付
- 催告函已发出
`.trim())
  })

  it("writes normalized markdown to timeline.md", async () => {
    await writeTimeline(
      "/cases/demo",
      `
# 2026年
## 1月
### 1月4日
* 买卖合同签订
  + 首付款已支付
`.trim(),
    )

    expect(mocks.createDirectory).toHaveBeenCalledWith("/cases/demo/.zhenguo")
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/timeline.md",
      `
# 2026年
## 1月
### 1月4日
- 买卖合同签订
  - 首付款已支付
`.trim(),
    )
  })

  it("normalizes existing and appended content before saving", async () => {
    mocks.readFile.mockResolvedValue(`
# 2026年
## 1月
### 1月4日
* 买卖合同签订
`.trim())

    await appendToTimeline(
      "/cases/demo",
      `
+ 首付款已支付
`.trim(),
    )

    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/timeline.md",
      `
# 2026年
## 1月
### 1月4日
- 买卖合同签订

- 首付款已支付
`.trim(),
    )
  })
})
