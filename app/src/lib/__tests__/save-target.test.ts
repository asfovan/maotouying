import { describe, expect, it } from "vitest"
import {
  getSaveTargetActionLabel,
  getSaveTargetLabel,
  SAVE_TARGETS,
} from "@/lib/save-target"

describe("save-target helpers", () => {
  it("lists the supported save targets in a stable order", () => {
    expect(SAVE_TARGETS).toEqual(["drafts", "notes"])
  })

  it("returns the label and action label for each target", () => {
    expect(getSaveTargetLabel("drafts")).toBe("草稿")
    expect(getSaveTargetLabel("notes")).toBe("笔记")
    expect(getSaveTargetActionLabel("drafts")).toBe("保存到草稿")
    expect(getSaveTargetActionLabel("notes")).toBe("保存到笔记")
  })
})
