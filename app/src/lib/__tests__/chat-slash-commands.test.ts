import { describe, expect, it } from "vitest"
import {
  filterChatSlashCommands,
  parseChatSlashCommand,
  planChatSlashCommand,
  resolveWorkflowCommandTargets,
  WORKFLOW_CHAT_COMMANDS,
  type ChatSlashCommandPlanInput,
} from "@/lib/chat-slash-commands"

function workflowCommand(command: "/contract" | "/timeline" | "/desensitize") {
  return WORKFLOW_CHAT_COMMANDS.find((item) => item.command === command)!
}

const contractFile = {
  title: "合同A.docx",
  path: "/cases/demo/materials/合同A.docx",
  kind: "file" as const,
}

function plan(overrides: Partial<ChatSlashCommandPlanInput> & { text: string }) {
  return planChatSlashCommand({
    mentions: [],
    selectedFile: null,
    isCommandOffered: () => true,
    decideWorkflowAccess: () => ({ allowed: true }),
    ...overrides,
  })
}

describe("chat slash commands", () => {
  it("parses commands after generated references and preserves multiline bodies", () => {
    const parsed = parseChatSlashCommand([
      "`@合同.docx`",
      "/contract 重点审查违约责任",
      "并关注争议解决条款",
    ].join("\n"))

    expect(parsed?.definition).toMatchObject({
      command: "/contract",
      kind: "workflow",
      workflowKey: "contract_review",
      toolName: "run_contract_review",
    })
    expect(parsed?.body).toBe("重点审查违约责任\n并关注争议解决条款")
  })

  it("does not parse unknown or buried slash commands", () => {
    expect(parseChatSlashCommand("/unknown 做点什么")).toBeNull()
    expect(parseChatSlashCommand("先解释下面内容\n/timeline")).toBeNull()
  })

  it("filters by command names and Chinese titles", () => {
    expect(filterChatSlashCommands("contract").map((item) => item.command)).toEqual(["/contract"])
    expect(filterChatSlashCommands("时间线").map((item) => item.command)).toEqual(["/timeline"])
    expect(filterChatSlashCommands("").map((item) => item.command)).toEqual([
      "/fabao",
      "/contract",
      "/timeline",
      "/desensitize",
    ])
  })

  it("uses explicit files before the current file for file workflows", () => {
    const explicit = [{
      title: "合同A.docx",
      path: "/cases/demo/materials/合同A.docx",
      kind: "file" as const,
    }]

    expect(resolveWorkflowCommandTargets(
      workflowCommand("/contract"),
      explicit,
      "/cases/demo/materials/当前合同.docx",
    )).toEqual({ ok: true, mentions: explicit })

    expect(resolveWorkflowCommandTargets(
      workflowCommand("/desensitize"),
      [],
      "/cases/demo/materials/当前合同.docx",
    )).toEqual({
      ok: true,
      mentions: [{
        title: "当前合同.docx",
        path: "/cases/demo/materials/当前合同.docx",
        kind: "file",
      }],
    })
  })

  it("keeps timeline unreferenced for case scope and rejects directories", () => {
    expect(resolveWorkflowCommandTargets(
      workflowCommand("/timeline"),
      [],
      "/cases/demo/materials/当前材料.docx",
    )).toEqual({ ok: true, mentions: [] })

    const rejected = resolveWorkflowCommandTargets(
      workflowCommand("/timeline"),
      [{
        title: "时间线材料",
        path: "/cases/demo/materials/timeline",
        kind: "directory",
      }],
      null,
    )
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) {
      expect(rejected.message).toContain("不能直接处理文件夹")
    }
  })

  it("requires a file for contract review and desensitization", () => {
    const contract = resolveWorkflowCommandTargets(workflowCommand("/contract"), [], null)
    const desensitize = resolveWorkflowCommandTargets(workflowCommand("/desensitize"), [], null)

    expect(contract.ok).toBe(false)
    expect(desensitize.ok).toBe(false)
  })
})

describe("planChatSlashCommand", () => {
  it("keeps ordinary chat and skill runs away from command handling", () => {
    expect(plan({ text: "帮我审查这份合同", mentions: [contractFile] })).toEqual({
      kind: "chat",
      mentions: [contractFile],
    })
    expect(plan({ text: "/contract 审查", mentions: [contractFile], skillRun: true })).toEqual({
      kind: "chat",
      mentions: [contractFile],
    })
  })

  it("plans a workflow command with its resolved targets", () => {
    expect(plan({ text: "/contract 重点看违约责任", mentions: [contractFile] })).toEqual({
      kind: "workflow",
      definition: workflowCommand("/contract"),
      mentions: [contractFile],
    })
  })

  it("routes pkulaw commands without workflow checks", () => {
    const result = plan({
      text: "/fabao 查一下类案",
      isCommandOffered: () => false,
      decideWorkflowAccess: () => ({ allowed: false, message: "不应触发" }),
    })

    expect(result).toMatchObject({ kind: "pkulaw", body: "查一下类案" })
  })

  it("rejects a workflow the catalog does not offer in chat", () => {
    const result = plan({
      text: "/contract",
      mentions: [contractFile],
      isCommandOffered: (definition) => definition.kind !== "workflow",
    })

    expect(result.kind).toBe("rejected")
    if (result.kind === "rejected") {
      expect(result.message).toContain("未开放聊天命令触发")
    }
  })

  it("rejects a workflow the current account may not execute", () => {
    const result = plan({
      text: "/desensitize",
      selectedFile: "/cases/demo/materials/当前合同.docx",
      decideWorkflowAccess: () => ({
        allowed: false,
        message: "文档脱敏需要登录后使用。",
        hint: "登录后可按账号授权开始新任务。",
      }),
    })

    expect(result).toEqual({
      kind: "rejected",
      mentions: [],
      message: "文档脱敏需要登录后使用。 登录后可按账号授权开始新任务。",
    })
  })

  it("rejects a workflow command without any usable target before checking access", () => {
    let accessChecked = false
    const result = plan({
      text: "/contract 审查",
      decideWorkflowAccess: () => {
        accessChecked = true
        return { allowed: true }
      },
    })

    expect(result.kind).toBe("rejected")
    expect(accessChecked).toBe(false)
  })
})
