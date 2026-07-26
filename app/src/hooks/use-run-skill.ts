import { useCallback } from "react"
import { buildSkillExecution, type SkillContext } from "@/lib/skill-runner"
import { getSkill } from "@/lib/skills-registry"
import { startAssistantSkillInMainWorkspace } from "@/lib/assistant-skill-run"
import { useChatSend } from "@/lib/use-chat-send"
import { normalizePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast } from "@/stores/toast-store"
import { createAppError } from "@/lib/app-error"
import type { FileNode } from "@/types/case"
import {
  createFolderSkillExecutionPlan,
  refreshFolderSkillExecutionPlan,
} from "@/lib/folder-skill-plan"
import {
  FOLDER_SKILL_CONFIRM_FILE_COUNT,
  type FolderSkillExecutionPlan,
} from "@/lib/folder-skill-types"

export const FOLDER_SKILL_WARN_FILE_COUNT = FOLDER_SKILL_CONFIRM_FILE_COUNT

export interface SkillRunTarget {
  path: string
  kind: "file" | "directory"
}

export type RunSkillResult =
  | { status: "started" }
  | {
      status: "requires-confirmation"
      plan: FolderSkillExecutionPlan
      target: SkillRunTarget
    }
  | { status: "rejected" }

export function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  const normalizedTarget = normalizePath(targetPath)
  for (const node of nodes) {
    if (normalizePath(node.path) === normalizedTarget) {
      return node
    }

    if (node.children?.length) {
      const nested = findNodeByPath(node.children, normalizedTarget)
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

export function formatFolderSkillBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(0, Math.round(bytes / 1024)).toLocaleString()} KB`
  }
  return `${(bytes / 1024 / 1024).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB`
}

export function buildFolderSkillWarningMessage(plan: FolderSkillExecutionPlan): string {
  const workload = plan.workload
  const strategy = plan.strategy === "comprehensive" ? "全面分批" : "检索精读"
  return [
    `已递归预检 ${workload.totalFiles} 个文件，共 ${formatFolderSkillBytes(workload.totalBytes)}，PDF 共 ${workload.pdfTotalPages} 页。`,
    `将采用“${strategy}”策略，预计 ${plan.estimatedBatchCount} 批，每批最多 ${plan.batchSize} 个支持文件。`,
    `策略原因：${plan.strategyReason}`,
    plan.confirmationReasons.length > 0
      ? `需要确认：${plan.confirmationReasons.join("；")}。`
      : "工作量在自动处理范围内。",
    plan.strategy === "retrieval"
      ? "结果将标记为“相关材料分析”，不承诺覆盖全部材料。"
      : "系统会自动继续后续批次，并在结束时展示完整覆盖报告。",
  ].join("\n")
}

export function useRunSkill() {
  const { sendMessage } = useChatSend()
  const runSkill = useCallback(async (
    skillId: string,
    options: {
      target?: SkillRunTarget
      confirmedPlan?: FolderSkillExecutionPlan
      confirmedPlanId?: string
    } = {},
  ): Promise<RunSkillResult> => {
    const skill = getSkill(skillId)
    if (!skill) {
      showErrorToast(createAppError("UNKNOWN", `技能不存在：${skillId}`, {
        hint: "请刷新技能目录，或确认技能尚未被删除。",
      }))
      return { status: "rejected" }
    }

    const appState = useAppStore.getState()
    const currentCase = appState.currentCase
    if (!currentCase) {
      showErrorToast(createAppError("MISSING_CONFIG", "请先打开案件后再运行技能。"))
      return { status: "rejected" }
    }

    let selectedNode: FileNode | null = null
    let target: SkillRunTarget | undefined

    if (skill.contextType !== "none") {
      target = options.target
      if (!target) {
        showErrorToast(createAppError(
          "MISSING_CONFIG",
          skill.contextType === "file" ? "此技能需要选择文件。" : "此技能需要选择文件夹。",
        ))
        return { status: "rejected" }
      }

      selectedNode = findNodeByPath(appState.fileTree, target.path)
      if (!selectedNode) {
        showErrorToast(createAppError("FILE_NOT_FOUND", "所选材料已不存在，请刷新文件树后重试。"))
        return { status: "rejected" }
      }

      const actualKind = selectedNode.is_dir ? "directory" : "file"
      if (target.kind !== actualKind) {
        showErrorToast(createAppError("MISSING_CONFIG", "所选材料类型已变化，请重新选择。"))
        return { status: "rejected" }
      }
      if (skill.contextType === "file" && actualKind !== "file") {
        showErrorToast(createAppError("MISSING_CONFIG", "此技能需要选择文件。"))
        return { status: "rejected" }
      }
      if (skill.contextType === "folder" && actualKind !== "directory") {
        showErrorToast(createAppError("MISSING_CONFIG", "此技能需要选择文件夹。"))
        return { status: "rejected" }
      }

      target = {
        path: normalizePath(selectedNode.path),
        kind: actualKind,
      }
    }

    const context: SkillContext = {
      currentCase,
      selectedPath: target?.path,
      selectedKind: target?.kind,
    }
    let folderPlan: FolderSkillExecutionPlan | undefined
    if (skill.contextType === "folder" && target) {
      try {
        if (options.confirmedPlan) {
          if (
            options.confirmedPlanId !== options.confirmedPlan.planId
            || normalizePath(options.confirmedPlan.casePath) !== normalizePath(currentCase.path)
            || normalizePath(options.confirmedPlan.targetDirectory) !== normalizePath(target.path)
          ) {
            showErrorToast(createAppError("FILE_CONFLICT", "文件夹技能执行计划与当前案件或目录不匹配，请重新运行。"))
            return { status: "rejected" }
          }
          const refreshed = await refreshFolderSkillExecutionPlan(options.confirmedPlan)
          if (refreshed.directoryFingerprint !== options.confirmedPlan.directoryFingerprint) {
            return { status: "requires-confirmation", plan: refreshed, target }
          }
          folderPlan = {
            ...options.confirmedPlan,
            userConfirmedSkipped: true,
          }
        } else {
          const rendered = buildSkillExecution({ skill, context })
          folderPlan = await createFolderSkillExecutionPlan({
            casePath: currentCase.path,
            targetDirectory: target.path,
            skill,
            renderedWorkflow: [rendered.userMessage, rendered.systemAddon].filter(Boolean).join("\n\n"),
          })
          if (folderPlan.requiresConfirmation) {
            return { status: "requires-confirmation", plan: folderPlan, target }
          }
        }
      } catch (error) {
        showErrorToast(error, { operation: "预检文件夹技能" })
        return { status: "rejected" }
      }
    }

    const execution = buildSkillExecution({ skill, context, folderPlan })
    const accepted = startAssistantSkillInMainWorkspace({
      requestCasePath: currentCase.path,
      execution,
      sendMessage,
    })

    return { status: accepted ? "started" : "rejected" }
  }, [sendMessage])

  return { runSkill }
}
