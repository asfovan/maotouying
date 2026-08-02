import { useCallback, useEffect, useRef, useState } from "react"
import { listDirectory } from "@/commands/fs"
import { getLlmAccessDecision } from "@/lib/llm-access"
import { validateChatLlmConfig } from "@/lib/llm-config"
import {
  runPkulawDocumentAction,
  type PkulawDocumentAction,
  type PkulawMarkdownSelection,
} from "@/lib/pkulaw-document-actions"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"
import { useAppStore } from "@/stores/app-store"
import { useEditorSessionStore } from "@/stores/editor-session-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

export function usePkulawDocumentAction() {
  const controllerRef = useRef<AbortController | null>(null)
  const [runningAction, setRunningAction] = useState<PkulawDocumentAction | null>(null)
  const [status, setStatus] = useState("")
  const currentCasePath = useAppStore((state) => state.currentCase?.path ?? null)

  const cancel = useCallback(() => {
    controllerRef.current?.abort()
  }, [])

  useEffect(() => {
    const unregister = registerAuthenticationRuntimeStopHandler(() => cancel())
    return () => {
      unregister()
      cancel()
    }
  }, [cancel])

  useEffect(() => {
    cancel()
  }, [cancel, currentCasePath])

  const run = useCallback(async (options: {
    action: PkulawDocumentAction
    filePath: string
    content?: string
    selection?: PkulawMarkdownSelection | null
  }) => {
    if (controllerRef.current) return null
    const appState = useAppStore.getState()
    const currentCase = appState.currentCase
    if (!currentCase) {
      showToast("请先打开案件后再使用北大法宝文档动作", "warning")
      return null
    }
    if (options.action === "verify_provisions") {
      const access = getLlmAccessDecision()
      if (!access.allowed) {
        showToast(`${access.message} ${access.hint}`, "warning")
        return null
      }
      const configError = validateChatLlmConfig(appState.llmConfig)
      if (configError) {
        showToast(configError, "warning")
        return null
      }
    }

    const controller = new AbortController()
    controllerRef.current = controller
    setRunningAction(options.action)
    setStatus("正在准备文档...")
    try {
      const result = await runPkulawDocumentAction({
        ...options,
        casePath: currentCase.path,
        config: appState.llmConfig,
        signal: controller.signal,
        onStatus: setStatus,
      })
      if (controller.signal.aborted) return null
      if (useAppStore.getState().currentCase?.path !== currentCase.path) return result
      if (!result.changed || !result.outputPath) {
        showToast(
          options.action === "verify_provisions"
            ? result.usedSelection
              ? "所选内容中未识别到可校验的法条引用，未生成新文档"
              : "当前文档中未识别到可校验的法条引用，未生成新文档"
            : result.usedSelection
              ? "所选内容中未识别到可转换的法规名称与条号，未生成新文档"
              : "当前文档中未识别到可转换的法规名称与条号，未生成新文档",
          "info",
        )
        return result
      }
      try {
        const tree = await listDirectory(currentCase.path)
        if (!controller.signal.aborted && useAppStore.getState().currentCase?.path === currentCase.path) {
          useAppStore.getState().setFileTree(tree)
        }
      } catch (error) {
        showErrorToast(error, { operation: "刷新案件文件" })
      }
      if (controller.signal.aborted || useAppStore.getState().currentCase?.path !== currentCase.path) {
        return result
      }
      if (result.savedToVersionHistory) {
        useEditorSessionStore.getState().requestVersionHistory(
          currentCase.path,
          result.outputPath,
        )
      }
      useAppStore.getState().openFileTab(result.outputPath)
      showToast(
        options.action === "verify_provisions"
          ? result.usedSelection
            ? "已基于选区生成法条校验文档，并保存校验前后版本"
            : "已生成法条校验文档，并保存校验前后版本"
          : result.usedSelection
            ? "已基于选区生成法宝超链文档，并保存转换前后版本"
            : "已生成法宝超链文档，并保存转换前后版本",
        "success",
      )
      return result
    } catch (error) {
      if (controller.signal.aborted) {
        showToast("已取消北大法宝文档处理", "info")
        return null
      }
      showErrorToast(error, { operation: "北大法宝文档处理" })
      return null
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null
      setRunningAction(null)
      setStatus("")
    }
  }, [])

  return { cancel, run, runningAction, status }
}
