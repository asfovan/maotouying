import { useState, useEffect } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { ensureCaseSubdirs, listDirectory, openCase } from "@/commands/fs"
import {
  getLastCase,
  loadLlmConfig,
  loadRightPanelCollapsed,
  saveLastCase,
} from "@/lib/project-store"
import { loadChatHistory } from "@/lib/persist"
import { setupAutoSave } from "@/lib/auto-save"
import { getSkillLoadErrors } from "@/lib/skills-registry"
import { AppLayout } from "@/components/layout/app-layout"
import { WelcomeScreen } from "@/components/case/welcome-screen"
import { CreateCaseDialog } from "@/components/case/create-case-dialog"
import { ToastRegion } from "@/components/ui/toast-region"
import { showToast } from "@/stores/toast-store"
import { useRunSkill } from "@/hooks/use-run-skill"
import type { Case } from "@/types/case"

function App() {
  const currentCase = useAppStore((s) => s.currentCase)
  const setCurrentCase = useAppStore((s) => s.setCurrentCase)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const setFileContent = useAppStore((s) => s.setFileContent)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const { runSkill } = useRunSkill()
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setupAutoSave()
  }, [])

  useEffect(() => {
    const appWindow = window as Window & {
      __runSkill?: (skillId: string) => Promise<void>
    }

    appWindow.__runSkill = runSkill

    return () => {
      delete appWindow.__runSkill
    }
  }, [runSkill])

  useEffect(() => {
    for (const error of getSkillLoadErrors()) {
      showToast(`技能加载失败：${error.message}`, "error")
    }
  }, [])

  useEffect(() => {
    async function init() {
      try {
        const savedConfig = await loadLlmConfig()
        if (savedConfig) {
          useAppStore.getState().setLlmConfig(savedConfig)
        }
        const savedRightPanelCollapsed = await loadRightPanelCollapsed()
        if (savedRightPanelCollapsed !== null) {
          useAppStore.getState().setRightPanelCollapsed(savedRightPanelCollapsed)
        }
        const lastCase = await getLastCase()
        if (lastCase) {
          try {
            const nextCase = await openCase(lastCase.path)
            await handleCaseOpened(nextCase)
          } catch {
            // Ignore missing case.
          }
        }
      } catch {
        // Ignore init errors and continue to the welcome screen.
      } finally {
        setLoading(false)
      }
    }
    init()
  }, [])

  async function handleCaseOpened(nextCase: Case) {
    setCurrentCase(nextCase)
    setSelectedFile(null)
    setFileContent("")
    setActiveView("overview")
    await saveLastCase(nextCase)

    try {
      await ensureCaseSubdirs(nextCase.path)
      const tree = await listDirectory(nextCase.path)
      setFileTree(tree)
    } catch (err) {
      console.error("Failed to load file tree:", err)
    }

    try {
      const savedChat = await loadChatHistory(nextCase.path)
      useChatStore.getState().reset()
      useChatStore.getState().setConversations(savedChat.conversations)
      useChatStore.getState().setMessages(savedChat.messages)
      if (savedChat.conversations.length > 0) {
        const sorted = [...savedChat.conversations].sort((a, b) => b.updatedAt - a.updatedAt)
        if (sorted[0]) {
          useChatStore.getState().setActiveConversation(sorted[0].id)
        }
      }
    } catch {
      useChatStore.getState().reset()
    }
  }

  async function handleSelectRecent(targetCase: Case) {
    try {
      const validated = await openCase(targetCase.path)
      await handleCaseOpened(validated)
    } catch (err) {
      showToast(`打开案件失败：${String(err)}`, "error")
    }
  }

  async function handleOpenCase() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "打开案件",
    })
    if (!selected) return
    try {
      const nextCase = await openCase(selected)
      await handleCaseOpened(nextCase)
    } catch (err) {
      showToast(`打开案件失败：${String(err)}`, "error")
    }
  }

  function handleSwitchCase() {
    setCurrentCase(null)
    setFileTree([])
    setSelectedFile(null)
    setFileContent("")
    setActiveView("overview")
    useChatStore.getState().reset()
  }

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
        加载中...
      </div>
    )
  }

  if (!currentCase) {
    return (
      <>
        <ToastRegion />
        <WelcomeScreen
          onCreateCase={() => setShowCreateDialog(true)}
          onOpenCase={handleOpenCase}
          onSelectCase={handleSelectRecent}
        />
        <CreateCaseDialog
          open={showCreateDialog}
          onOpenChange={setShowCreateDialog}
          onCreated={handleCaseOpened}
        />
      </>
    )
  }

  return (
    <>
      <ToastRegion />
      <AppLayout onSwitchCase={handleSwitchCase} />
      <CreateCaseDialog
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        onCreated={handleCaseOpened}
      />
    </>
  )
}

export default App
