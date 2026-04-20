import { createElement, useCallback, useMemo, useState } from "react"
import { runSkill, renderTemplate, type SkillContext } from "@/lib/skill-runner"
import { useChatSend } from "@/lib/use-chat-send"
import { getSkill } from "@/lib/skills-registry"
import { renderTemplateBody, listTemplates } from "@/lib/template-store"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { showToast } from "@/stores/toast-store"
import { TemplatePickDialog } from "@/components/templates/template-pick-dialog"
import type { FileNode } from "@/types/case"
import type { Template } from "@/types/template"

export const FOLDER_SKILL_WARN_FILE_COUNT = 20

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node
    }

    if (node.children?.length) {
      const nested = findNodeByPath(node.children, targetPath)
      if (nested) {
        return nested
      }
    }
  }

  return null
}

export function countFilesRecursive(node: FileNode): number {
  if (!node.is_dir) {
    return 1
  }

  return (node.children ?? []).reduce((sum, child) => sum + countFilesRecursive(child), 0)
}

export function buildFolderSkillWarningMessage(fileCount: number): string {
  return `当前文件夹包含 ${fileCount} 个文件，数量较多。文件过多会使 AI 处理时间显著增加，并可能超出上下文限制、降低分析准确度。建议精简至 ${FOLDER_SKILL_WARN_FILE_COUNT} 个以内，或选择子文件夹分批处理。`
}

export function useRunSkill() {
  const { sendMessage } = useChatSend()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerTemplates, setPickerTemplates] = useState<Template[]>([])
  const [pendingSkillId, setPendingSkillId] = useState<string | null>(null)

  const executeSkill = useCallback(
    async (
      skillId: string,
      options?: {
        runtimeConversationTitle?: string
        runtimeUserMessage?: string
        runtimeDisplayContent?: string
        runtimeSkillMeta?: {
          defaultFilename?: string
          defaultTarget?: "drafts" | "notes"
        }
      },
    ) => {
      const skill = getSkill(skillId)
      if (!skill) {
        showToast(`技能不存在：${skillId}`, "error")
        return
      }

      const appState = useAppStore.getState()
      const currentCase = appState.currentCase
      if (!currentCase) {
        showToast("请先打开案件后再运行技能", "error")
        return
      }

      const selectedPath = appState.selectedFile ?? undefined
      const selectedNode = selectedPath ? findNodeByPath(appState.fileTree, selectedPath) : null
      const selectedKind = selectedNode ? (selectedNode.is_dir ? "directory" : "file") : undefined

      if (skill.contextType !== "none" && !selectedPath) {
        showToast("请先在文件树选择文件/文件夹", "error")
        return
      }

      if (skill.contextType === "file" && selectedKind !== "file") {
        showToast("此技能需要选择文件", "error")
        return
      }

      if (skill.contextType === "folder" && selectedKind !== "directory") {
        showToast("此技能需要选择文件夹", "error")
        return
      }

      if (skill.contextType === "folder" && selectedNode?.is_dir) {
        const fileCount = countFilesRecursive(selectedNode)
        if (fileCount > FOLDER_SKILL_WARN_FILE_COUNT) {
          const context: SkillContext = {
            currentCase,
            selectedPath,
            selectedKind,
          }
          const chatState = useChatStore.getState()
          const conversationId = chatState.createConversation()

          chatState.renameConversation(
            conversationId,
            options?.runtimeConversationTitle ?? renderTemplate(skill.conversationTitle, context),
          )
          chatState.addMessageToConversation(
            conversationId,
            "assistant",
            buildFolderSkillWarningMessage(fileCount),
          )
          appState.setRightPanelCollapsed(false)
          appState.setSelectedFile(selectedPath ?? null)
          return
        }
      }

      const context: SkillContext = {
        currentCase,
        selectedPath,
        selectedKind,
      }

      await runSkill({
        skill,
        context,
        runtimeConversationTitle: options?.runtimeConversationTitle,
        runtimeUserMessage: options?.runtimeUserMessage,
        runtimeDisplayContent: options?.runtimeDisplayContent,
        runtimeSkillMeta: options?.runtimeSkillMeta,
        sendMessage: async (text, messageOptions) => {
          await sendMessage(text, messageOptions)
        },
        chatActions: {
          createConversation: useChatStore.getState().createConversation,
          renameConversation: useChatStore.getState().renameConversation,
        },
        appActions: {
          setActiveView: appState.setActiveView,
          setRightPanelCollapsed: appState.setRightPanelCollapsed,
          setSelectedFile: appState.setSelectedFile,
        },
      })
    },
    [sendMessage],
  )

  const runSkillById = useCallback(
    async (skillId: string) => {
      const skill = getSkill(skillId)
      if (!skill) {
        showToast(`技能不存在：${skillId}`, "error")
        return
      }

      const appState = useAppStore.getState()
      const currentCase = appState.currentCase
      if (!currentCase) {
        showToast("请先打开案件后再运行技能", "error")
        return
      }

      if (skill.id === "draft_from_template") {
        const templates = await listTemplates(currentCase.path)
        if (!templates.length) {
          showToast("未扫描到可用模板，请先在用户或案件模板目录放入 Markdown 模板", "error")
          return
        }

        setPickerTemplates(templates)
        setPendingSkillId(skill.id)
        setPickerOpen(true)
        return
      }

      await executeSkill(skillId)
    },
    [executeSkill],
  )

  const handleTemplateConfirmed = useCallback(
    async (template: Template) => {
      const skillId = pendingSkillId
      setPickerOpen(false)
      setPendingSkillId(null)
      if (!skillId) {
        return
      }

      const skill = getSkill(skillId)
      const currentCase = useAppStore.getState().currentCase
      if (!skill || !currentCase) {
        return
      }

      const context: SkillContext = {
        currentCase,
        selectedPath: undefined,
        selectedKind: undefined,
      }

      const runtimeUserMessage = [
        renderTemplate(skill.userPromptTemplate, context, { templateName: template.name }),
        "",
        "[模板信息]",
        `- 名称：${template.name}`,
        `- 分类：${template.category}`,
        template.description ? `- 说明：${template.description}` : "",
        "",
        "[模板正文]",
        renderTemplateBody(template, context),
      ]
        .filter(Boolean)
        .join("\n")

      await executeSkill(skill.id, {
        runtimeConversationTitle: renderTemplate(skill.conversationTitle, context, { templateName: template.name }),
        runtimeUserMessage,
        runtimeDisplayContent: `已应用技能：${skill.name}（${template.name}）`,
        runtimeSkillMeta: {
          defaultFilename: renderTemplate(skill.defaultFilename, context, { templateName: template.name }),
          defaultTarget: skill.defaultSaveTarget,
        },
      })
    },
    [executeSkill, pendingSkillId],
  )

  const templatePickerDialog = useMemo(
    () =>
      createElement(TemplatePickDialog, {
        open: pickerOpen,
        onOpenChange: setPickerOpen,
        templates: pickerTemplates,
        onConfirm: (template: Template) => {
          void handleTemplateConfirmed(template)
        },
      }),
    [handleTemplateConfirmed, pickerOpen, pickerTemplates],
  )

  return { runSkill: runSkillById, templatePickerDialog }
}
