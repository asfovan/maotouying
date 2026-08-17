import type { WorkflowConfig } from "@/lib/api/workflows"
import { getWorkflowConfigsSnapshot } from "@/hooks/use-workflow-configs"
import {
  CHAT_SLASH_COMMANDS,
  planChatSlashCommand,
  type ChatSlashCommandDefinition,
  type ChatSlashCommandPlan,
  type WorkflowChatCommandDefinition,
} from "@/lib/chat-slash-commands"
import { getWorkflowActionDecision } from "@/lib/workflow-authorization"
import type { MessageReference } from "@/stores/chat-store"

/**
 * 工作流目录是否把该命令开放给聊天触发。`triggerable_in_chat` 由服务端下发,
 * 关闭后命令既不出现在斜杠菜单里,手动输入也会被本地拒绝。
 */
export function isChatCommandOfferedInCatalog(
  definition: ChatSlashCommandDefinition,
  configs: readonly WorkflowConfig[] = getWorkflowConfigsSnapshot(),
): boolean {
  if (definition.kind !== "workflow") {
    return true
  }
  const config = configs.find((item) => item.key === definition.workflowKey)
  return Boolean(config && config.enabled !== false && config.triggerable_in_chat)
}

export function listOfferedChatSlashCommands(
  configs: readonly WorkflowConfig[] = getWorkflowConfigsSnapshot(),
): ChatSlashCommandDefinition[] {
  return CHAT_SLASH_COMMANDS.filter((item) => isChatCommandOfferedInCatalog(item, configs))
}

export function planChatMessageCommand(params: {
  text: string
  mentions: readonly MessageReference[]
  selectedFile: string | null
  skillRun?: boolean
}): ChatSlashCommandPlan {
  return planChatSlashCommand({
    ...params,
    isCommandOffered: (definition) => isChatCommandOfferedInCatalog(definition),
    decideWorkflowAccess: (command: WorkflowChatCommandDefinition) => (
      getWorkflowActionDecision(command.workflowKey, "execute")
    ),
  })
}
