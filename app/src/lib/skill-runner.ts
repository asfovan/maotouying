import type { Case } from "@/types/case"
import { getFileName, getFileStem, normalizePath, relativePath } from "@/lib/path-utils"
import type { MessageReference, SkillExecutionMeta } from "@/stores/chat-store"
import type { Skill } from "@/lib/skill-types"
import { buildFolderSkillExecutionAddon } from "@/lib/folder-skill-plan"
import type { FolderSkillExecutionPlan } from "@/lib/folder-skill-types"

export interface SkillContext {
  currentCase: Case
  selectedPath?: string
  selectedKind?: "file" | "directory"
}

export const SKILL_SYSTEM_PROMPT_BASE = `你正在执行一个律师工作技能，输出必须严格遵循以下原则：
1. 使用 Markdown 格式，小节用「一、二、三、…」的中文序号
2. 每份输出的最后三节固定为：
   - 「风险提示」：以列表形式列出法律风险点
   - 「待补充信息」：列出凭现有材料无法判断、需律师进一步核实的事项
   - 「需律师复核」：明确声明"以上内容由 AI 生成，不构成法律意见，请律师复核后使用"
3. 不允许捏造事实或引用材料中不存在的内容；无法从材料中获取时写明「材料未涵盖」
4. 金额、日期、当事人姓名必须与材料一致，不要改写`

function formatDate(date: Date): string {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, "0")
  const day = `${date.getDate()}`.padStart(2, "0")
  return `${year}-${month}-${day}`
}

function getTemplateValues(context: SkillContext): Record<string, string | undefined> {
  const selectedPath = context.selectedPath ? normalizePath(context.selectedPath).replace(/\/+$/, "") : undefined
  const kind = context.selectedKind
  const basename = selectedPath ? getFileName(selectedPath) : undefined
  const relPath =
    selectedPath
      ? relativePath(context.currentCase.path, selectedPath) ?? normalizePath(selectedPath)
      : undefined

  return {
    basename,
    caseName: context.currentCase.name,
    caseNumber: context.currentCase.caseNumber,
    case_path: context.currentCase.path,
    caseType: context.currentCase.caseType,
    clientName: undefined,
    filestem: kind === "file" && selectedPath ? getFileStem(selectedPath) : undefined,
    foldername: kind === "directory" && basename ? basename : undefined,
    relative_path: relPath,
    date: formatDate(new Date()),
  }
}

export function renderTemplate(
  template: string,
  context: SkillContext,
  extraValues?: Record<string, string | undefined>,
): string {
  const values = {
    ...getTemplateValues(context),
    ...extraValues,
  }

  return template.replace(/\{([a-zA-Z_]+)\}/g, (match, key: string) => values[key] ?? match)
}

export interface RenderedSkillExecution {
  userMessage: string
  displayContent: string
  conversationTitle: string
  mentionedFiles: MessageReference[]
  skillMeta: SkillExecutionMeta
  systemAddon: string
  folderPlan?: FolderSkillExecutionPlan
}

export function buildSkillExecution(params: {
  skill: Skill
  context: SkillContext
  runtimeConversationTitle?: string
  runtimeUserMessage?: string
  runtimeDisplayContent?: string
  runtimeSkillMeta?: Partial<SkillExecutionMeta>
  folderPlan?: FolderSkillExecutionPlan
}): RenderedSkillExecution {
  const {
    skill,
    context,
    runtimeConversationTitle,
    runtimeDisplayContent,
    runtimeSkillMeta,
    runtimeUserMessage,
    folderPlan,
  } = params
  const selectedPath = context.selectedPath ? normalizePath(context.selectedPath) : undefined
  const skillTemplateValues = {
    name: skill.name,
  }
  const userMessage =
    runtimeUserMessage ?? renderTemplate(skill.userPromptTemplate, context, skillTemplateValues)
  const mentionedFiles: MessageReference[] =
    selectedPath && context.selectedKind
      ? [
          {
            title: getFileName(selectedPath),
            path: selectedPath,
            kind: context.selectedKind,
          },
        ]
      : []
  const skillMeta: SkillExecutionMeta = {
    skillId: skill.id,
    skillName: runtimeSkillMeta?.skillName ?? skill.name,
    systemAddon: runtimeSkillMeta?.systemAddon ?? skill.systemAddon,
    defaultFilename:
      runtimeSkillMeta?.defaultFilename ??
      renderTemplate(skill.defaultFilename, context, skillTemplateValues),
    defaultTarget: runtimeSkillMeta?.defaultTarget ?? skill.defaultSaveTarget,
    ...(folderPlan ? { folderPlan } : {}),
  }
  const resolvedConversationTitle =
    runtimeConversationTitle ?? renderTemplate(skill.conversationTitle, context, skillTemplateValues)

  return {
    userMessage,
    displayContent: runtimeDisplayContent ?? `已应用技能：${skill.name}`,
    mentionedFiles,
    skillMeta,
    systemAddon: folderPlan
      ? buildFolderSkillExecutionAddon(skillMeta.systemAddon ?? skill.systemAddon, folderPlan)
      : skillMeta.systemAddon ?? skill.systemAddon,
    conversationTitle: resolvedConversationTitle,
    ...(folderPlan ? { folderPlan } : {}),
  }
}
