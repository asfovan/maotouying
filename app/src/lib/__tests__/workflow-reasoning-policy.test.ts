import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const WORKFLOW_AND_SKILL_FILES = [
  "../use-chat-send.ts",
  "../contract-review-task.ts",
  "../document-desensitization-task.ts",
  "../timeline-task.ts",
  "../timeline-generator.ts",
  "../evidence-matching.ts",
  "../ai-tools/run-batch-analysis.ts",
  "../folder-skill-plan.ts",
  "../skill-runner.ts",
  "../document-extract-pipeline.ts",
] as const

describe("workflow reasoning policy", () => {
  it.each(WORKFLOW_AND_SKILL_FILES)("does not hardcode reasoning overrides in %s", (relativePath) => {
    const source = readFileSync(new URL(relativePath, import.meta.url), "utf8")

    expect(source).not.toMatch(/\bthinkingLevel\s*:\s*["']/)
    expect(source).not.toMatch(/\beffortLevel\s*:\s*["']/)
  })
})
