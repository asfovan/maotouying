import { getFileName } from "@/lib/path-utils"
import type { MessageReference } from "@/stores/chat-store"

export type PkulawSlashCommand = "/fabao"
export type WorkflowChatSlashCommand = "/contract" | "/timeline" | "/desensitize"
export type ChatSlashCommand = PkulawSlashCommand | WorkflowChatSlashCommand

export type WorkflowChatToolName =
  | "run_contract_review"
  | "run_timeline_extraction"
  | "run_document_desensitization"

export type WorkflowChatKey =
  | "contract_review"
  | "timeline"
  | "document_desensitization"

type ChatSlashCommandBase<TCommand extends ChatSlashCommand> = {
  command: TCommand
  title: string
  description: string
}

export type PkulawChatCommandDefinition = ChatSlashCommandBase<PkulawSlashCommand> & {
  kind: "pkulaw"
}

export type WorkflowChatCommandDefinition = ChatSlashCommandBase<WorkflowChatSlashCommand> & {
  kind: "workflow"
  workflowKey: WorkflowChatKey
  toolName: WorkflowChatToolName
}

export type ChatSlashCommandDefinition =
  | PkulawChatCommandDefinition
  | WorkflowChatCommandDefinition

export const CHAT_SLASH_COMMANDS: readonly ChatSlashCommandDefinition[] = [
  {
    command: "/fabao",
    title: "北大法宝",
    description: "自然语言调用法规、法条、案例检索与溯源",
    kind: "pkulaw",
  },
  {
    command: "/contract",
    title: "合同审查",
    description: "对引用或当前打开的合同执行结构化风险审查",
    kind: "workflow",
    workflowKey: "contract_review",
    toolName: "run_contract_review",
  },
  {
    command: "/timeline",
    title: "时间线",
    description: "从引用文件或全案时间线文件中提取事件",
    kind: "workflow",
    workflowKey: "timeline",
    toolName: "run_timeline_extraction",
  },
  {
    command: "/desensitize",
    title: "文档脱敏",
    description: "对引用或当前打开的文档执行完整脱敏",
    kind: "workflow",
    workflowKey: "document_desensitization",
    toolName: "run_document_desensitization",
  },
] as const

export const WORKFLOW_CHAT_COMMANDS = CHAT_SLASH_COMMANDS.filter(
  (item): item is WorkflowChatCommandDefinition => item.kind === "workflow",
)

export const PKULAW_CHAT_COMMANDS = CHAT_SLASH_COMMANDS.filter(
  (item): item is PkulawChatCommandDefinition => item.kind === "pkulaw",
)

export const WORKFLOW_CHAT_COMMAND_KEYS: readonly WorkflowChatKey[] =
  WORKFLOW_CHAT_COMMANDS.map((item) => item.workflowKey)

export function filterChatSlashCommands(
  query: string,
  commands: readonly ChatSlashCommandDefinition[] = CHAT_SLASH_COMMANDS,
): ChatSlashCommandDefinition[] {
  const normalized = query.trim().replace(/^\//, "").toLocaleLowerCase("zh-CN")
  if (!normalized) return [...commands]
  return commands.filter((item) => (
    `${item.title} ${item.command} ${item.description}`
      .toLocaleLowerCase("zh-CN")
      .includes(normalized)
  ))
}

export interface ParsedChatSlashCommand {
  definition: ChatSlashCommandDefinition
  body: string
}

function commandSource(text: string) {
  const lines = text.split(/\r?\n/)
  let start = 0
  while (start < lines.length && !lines[start]?.trim()) start += 1
  const mentionLinePattern = /^(?:`@[^`]+`)(?:\s+`@[^`]+`)*$/
  if (mentionLinePattern.test(lines[start]?.trim() ?? "")) start += 1
  while (start < lines.length && !lines[start]?.trim()) start += 1
  return lines.slice(start).join("\n").trimStart()
}

export function parseChatSlashCommand(text: string): ParsedChatSlashCommand | null {
  const source = commandSource(text)
  const match = /^(\/\S+)(?:[ \t]+([^\n]*))?(?:\n([\s\S]*))?$/.exec(source)
  if (!match) return null
  const definition = CHAT_SLASH_COMMANDS.find((item) => item.command === match[1])
  if (!definition) return null
  const body = [match[2], match[3]].filter(Boolean).join("\n").trim()
  return { definition, body }
}

export function getWorkflowChatCommandByKey(
  workflowKey: string,
): WorkflowChatCommandDefinition | undefined {
  return WORKFLOW_CHAT_COMMANDS.find((item) => item.workflowKey === workflowKey)
}

export type WorkflowCommandTargetResolution =
  | { ok: true; mentions: MessageReference[] }
  | { ok: false; mentions: MessageReference[]; message: string }

export function resolveWorkflowCommandTargets(
  command: WorkflowChatCommandDefinition,
  mentions: readonly MessageReference[],
  selectedFile: string | null,
): WorkflowCommandTargetResolution {
  const explicitMentions = [...mentions]
  if (explicitMentions.some((mention) => mention.kind === "directory")) {
    return {
      ok: false,
      mentions: explicitMentions,
      message: command.command === "/timeline"
        ? "`/timeline` 不能直接处理文件夹。请引用具体文件；如需处理全案时间线文件，请移除文件夹引用后直接发送 `/timeline`。"
        : `${command.command} 只能处理具体文件，请改为引用一个或多个文件。`,
    }
  }

  const fileMentions = explicitMentions.filter((mention) => mention.kind === "file")
  if (command.command === "/timeline" || fileMentions.length > 0) {
    return { ok: true, mentions: fileMentions }
  }

  if (selectedFile) {
    return {
      ok: true,
      mentions: [{
        title: getFileName(selectedFile),
        path: selectedFile,
        kind: "file",
      }],
    }
  }

  return {
    ok: false,
    mentions: [],
    message: `${command.command} 需要具体文件。请先引用文件，或打开目标文件后重新发送该命令。`,
  }
}

export interface WorkflowCommandAccessDecision {
  allowed: boolean
  message?: string
  hint?: string
}

export interface ChatSlashCommandPlanInput {
  text: string
  mentions: readonly MessageReference[]
  selectedFile: string | null
  /** 技能运行等由应用构造的消息不参与斜杠命令解析。 */
  skillRun?: boolean
  /** 工作流目录是否把该命令开放给聊天触发。 */
  isCommandOffered: (definition: ChatSlashCommandDefinition) => boolean
  /** 会员/租约维度的执行授权,仅对工作流命令调用。 */
  decideWorkflowAccess: (
    command: WorkflowChatCommandDefinition,
  ) => WorkflowCommandAccessDecision
}

export type ChatSlashCommandPlan =
  | { kind: "chat"; mentions: MessageReference[] }
  | {
      kind: "pkulaw"
      definition: PkulawChatCommandDefinition
      body: string
      mentions: MessageReference[]
    }
  | {
      kind: "workflow"
      definition: WorkflowChatCommandDefinition
      mentions: MessageReference[]
    }
  | { kind: "rejected"; message: string; mentions: MessageReference[] }

export function chatCommandUnavailableMessage(
  command: WorkflowChatCommandDefinition,
): string {
  return `${command.command} 当前未开放聊天命令触发。请在工作流页面运行${command.title}，或稍后重试。`
}

/**
 * 把一条待发送的聊天消息解析成执行计划。纯函数:目录状态和会员授权都由调用方注入,
 * 便于在没有 store 的环境里测试完整判定链路。
 */
export function planChatSlashCommand(
  input: ChatSlashCommandPlanInput,
): ChatSlashCommandPlan {
  const mentions = [...input.mentions]
  if (input.skillRun) {
    return { kind: "chat", mentions }
  }

  const parsed = parseChatSlashCommand(input.text)
  if (!parsed) {
    return { kind: "chat", mentions }
  }

  if (parsed.definition.kind === "pkulaw") {
    return {
      kind: "pkulaw",
      definition: parsed.definition,
      body: parsed.body,
      mentions,
    }
  }

  const command = parsed.definition
  if (!input.isCommandOffered(command)) {
    return {
      kind: "rejected",
      mentions,
      message: chatCommandUnavailableMessage(command),
    }
  }

  const targets = resolveWorkflowCommandTargets(command, mentions, input.selectedFile)
  if (!targets.ok) {
    return { kind: "rejected", mentions: targets.mentions, message: targets.message }
  }

  const access = input.decideWorkflowAccess(command)
  if (!access.allowed) {
    return {
      kind: "rejected",
      mentions,
      message: [access.message, access.hint].filter(Boolean).join(" ")
        || chatCommandUnavailableMessage(command),
    }
  }

  return { kind: "workflow", definition: command, mentions: targets.mentions }
}
