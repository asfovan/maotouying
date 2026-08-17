import { describe, expect, it } from "vitest"
import type { WorkflowConfig } from "@/lib/api/workflows"
import {
  isChatCommandOfferedInCatalog,
  listOfferedChatSlashCommands,
} from "@/lib/chat-command-availability"
import { PKULAW_CHAT_COMMANDS, WORKFLOW_CHAT_COMMANDS } from "@/lib/chat-slash-commands"

function config(key: string, overrides: Partial<WorkflowConfig> = {}): WorkflowConfig {
  return {
    key,
    vip_only: false,
    is_free: true,
    triggerable_in_chat: true,
    official: true,
    sort_order: 10,
    enabled: true,
    ...overrides,
  }
}

const fullCatalog: WorkflowConfig[] = [
  config("contract_review"),
  config("timeline"),
  config("document_desensitization"),
  config("evidence_book", { triggerable_in_chat: false }),
]

describe("chat command availability", () => {
  it("offers pkulaw regardless of the workflow catalog", () => {
    expect(isChatCommandOfferedInCatalog(PKULAW_CHAT_COMMANDS[0]!, [])).toBe(true)
  })

  it("hides a workflow command the catalog closed for chat", () => {
    const catalog = fullCatalog.map((item) => (
      item.key === "timeline" ? { ...item, triggerable_in_chat: false } : item
    ))

    expect(listOfferedChatSlashCommands(catalog).map((item) => item.command)).toEqual([
      "/fabao",
      "/contract",
      "/desensitize",
    ])
  })

  it("hides a workflow command the catalog disabled entirely", () => {
    const catalog = fullCatalog.map((item) => (
      item.key === "contract_review" ? { ...item, enabled: false } : item
    ))

    expect(listOfferedChatSlashCommands(catalog).map((item) => item.command)).not.toContain(
      "/contract",
    )
  })

  it("hides every workflow command when the catalog is empty", () => {
    expect(listOfferedChatSlashCommands([]).map((item) => item.command)).toEqual(["/fabao"])
    for (const command of WORKFLOW_CHAT_COMMANDS) {
      expect(isChatCommandOfferedInCatalog(command, [])).toBe(false)
    }
  })
})
