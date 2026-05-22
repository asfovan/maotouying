import { useCallback } from "react"
import { runSkill, renderTemplate, type SkillContext } from "@/lib/skill-runner"
import { useChatSend } from "@/lib/use-chat-send"
import { getSkill } from "@/lib/skills-registry"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { showErrorToast } from "@/stores/toast-store"
import { createAppError } from "@/lib/app-error"
import type { FileNode } from "@/types/case"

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
        showErrorToast(createAppError("UNKNOWN", `技能不存在：${skillId}`, { hint: "请检查技能是否被删除或重命名。" }))
        return
      }

      const appState = useAppStore.getState()
      const currentCase = appState.currentCase
      if (!currentCase) {
        showErrorToast(createAppError("MISSING_CONFIG", "请先打开案件后再运行技能。"))
        return
      }

      const selectedPath = appState.selectedFile ?? undefined
      const selectedNode = selectedPath ? findNodeByPath(appState.fileTree, selectedPath) : null
      const selectedKind = selectedNode ? (selectedNode.is_dir ? "directory" : "file") : undefined

      if (skill.contextType !== "none" && !selectedPath) {
        showErrorToast(createAppError("MISSING_CONFIG", "请先在文件树选择文件/文件夹。"))
        return
      }

      if (skill.contextType === "file" && selectedKind !== "file") {
        showErrorToast(createAppError("MISSING_CONFIG", "此技能需要选择文件。"))
        return
      }

      if (skill.contextType === "folder" && selectedKind !== "directory") {
        showErrorToast(createAppError("MISSING_CONFIG", "此技能需要选择文件夹。"))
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
        showErrorToast(createAppError("UNKNOWN", `技能不存在：${skillId}`, { hint: "请检查技能是否被删除或重命名。" }))
        return
      }

      const appState = useAppStore.getState()
      const currentCase = appState.currentCase
      if (!currentCase) {
        showErrorToast(createAppError("MISSING_CONFIG", "请先打开案件后再运行技能。"))
        return
      }

      await executeSkill(skillId)
    },
    [executeSkill],
  )

  return { runSkill: runSkillById }
}
