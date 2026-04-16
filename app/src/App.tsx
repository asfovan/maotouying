import { useState, useEffect } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { listDirectory, openWorkspace } from "@/commands/fs"
import { getLastWorkspace, saveLastWorkspace, loadLlmConfig } from "@/lib/project-store"
import { loadChatHistory } from "@/lib/persist"
import { setupAutoSave } from "@/lib/auto-save"
import { AppLayout } from "@/components/layout/app-layout"
import { WelcomeScreen } from "@/components/project/welcome-screen"
import { CreateProjectDialog } from "@/components/project/create-project-dialog"
import type { Workspace } from "@/types/workspace"

function App() {
  const workspace = useAppStore((s) => s.workspace)
  const setWorkspace = useAppStore((s) => s.setWorkspace)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const setFileContent = useAppStore((s) => s.setFileContent)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setupAutoSave()
  }, [])

  useEffect(() => {
    async function init() {
      try {
        const savedConfig = await loadLlmConfig()
        if (savedConfig) {
          useAppStore.getState().setLlmConfig(savedConfig)
        }
        const lastWorkspace = await getLastWorkspace()
        if (lastWorkspace) {
          try {
            const nextWorkspace = await openWorkspace(lastWorkspace.path)
            await handleWorkspaceOpened(nextWorkspace)
          } catch {
            // Ignore missing workspace.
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

  async function handleWorkspaceOpened(nextWorkspace: Workspace) {
    setWorkspace(nextWorkspace)
    setSelectedFile(null)
    setFileContent("")
    setActiveView("files")
    await saveLastWorkspace(nextWorkspace)

    try {
      const tree = await listDirectory(nextWorkspace.path)
      setFileTree(tree)
    } catch (err) {
      console.error("Failed to load file tree:", err)
    }

    try {
      const savedChat = await loadChatHistory(nextWorkspace.path)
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

  async function handleSelectRecent(nextWorkspace: Workspace) {
    try {
      const validated = await openWorkspace(nextWorkspace.path)
      await handleWorkspaceOpened(validated)
    } catch (err) {
      window.alert(`打开工作区失败：${String(err)}`)
    }
  }

  async function handleOpenWorkspace() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "打开工作区",
    })
    if (!selected) return
    try {
      const nextWorkspace = await openWorkspace(selected)
      await handleWorkspaceOpened(nextWorkspace)
    } catch (err) {
      window.alert(`打开工作区失败：${String(err)}`)
    }
  }

  function handleSwitchWorkspace() {
    setWorkspace(null)
    setFileTree([])
    setSelectedFile(null)
    setFileContent("")
    useChatStore.getState().reset()
  }

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
        加载中...
      </div>
    )
  }

  if (!workspace) {
    return (
      <>
        <WelcomeScreen
          onCreateProject={() => setShowCreateDialog(true)}
          onOpenProject={handleOpenWorkspace}
          onSelectProject={handleSelectRecent}
        />
        <CreateProjectDialog
          open={showCreateDialog}
          onOpenChange={setShowCreateDialog}
          onCreated={handleWorkspaceOpened}
        />
      </>
    )
  }

  return (
    <>
      <AppLayout onSwitchProject={handleSwitchWorkspace} />
      <CreateProjectDialog
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        onCreated={handleWorkspaceOpened}
      />
    </>
  )
}

export default App
