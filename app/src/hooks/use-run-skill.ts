import { useCallback } from "react"
import { runSkill, type SkillContext } from "@/lib/skill-runner"
import { useChatSend } from "@/lib/use-chat-send"
import { getSkill } from "@/lib/skills-registry"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { showToast } from "@/stores/toast-store"
import type { FileNode } from "@/types/case"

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

export function useRunSkill() {
  const { sendMessage } = useChatSend()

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

      const context: SkillContext = {
        currentCase,
        selectedPath,
        selectedKind,
      }

      await runSkill({
        skill,
        context,
        sendMessage: async (text, options) => {
          await sendMessage(text, options)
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

  return { runSkill: runSkillById }
}
