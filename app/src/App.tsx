import { lazy, Suspense, useState, useEffect, useRef } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { CircleAlert } from "lucide-react"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { ensureCaseSubdirs, listDirectory, openCase } from "@/commands/fs"
import {
  getLastCase,
  loadLlmConfig,
  loadPanelLayoutState,
  loadWorkspaceSession,
  queueWorkspaceSessionSave,
  saveLastCase,
} from "@/lib/project-store"
import { loadChatHistory } from "@/lib/persist"
import { setupAutoSave } from "@/lib/auto-save"
import {
  confirmDiscardDirtyDocuments,
  getDirtyDocuments,
} from "@/stores/editor-session-store"
import { loadExternalSkills } from "@/lib/external-skills-loader"
import {
  getSkillLoadErrors,
  setExternalSkillLoadErrors,
  setExternalSkills,
} from "@/lib/skills-registry"
import { WelcomeScreen } from "@/components/case/welcome-screen"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AuthGate } from "@/components/auth/auth-gate"
import { LoginDialog } from "@/components/auth/login-dialog"
import { ToolBudgetDialog } from "@/components/chat/tool-budget-dialog"
import { MandatoryUpdateDialog } from "@/components/update/mandatory-update-dialog"
import { checkForUpdate } from "@/lib/updater"
import { useUpdateStore } from "@/stores/update-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { useRunSkill } from "@/hooks/use-run-skill"
import { prepareDevelopmentCredentials } from "@/lib/development-credential-migration"
import type { Case } from "@/types/case"
import { AppLoadingScreen } from "@/components/app/app-loading-screen"
import { normalizePath } from "@/lib/path-utils"
import { flushWorkspacePersistence } from "@/lib/workspace-persistence-queue"
import {
  normalizeWorkspaceCasePath,
  normalizeWorkspaceSession,
} from "@/lib/workspace-session"
import type { FileNode } from "@/types/case"
import { setupMainAssistantWindowBridge } from "@/lib/assistant-window"

const INIT_TIMEOUT_MS = 3000
const STARTUP_UPDATE_CHECK_DELAY_MS = 5_000
const LLM_CONFIG_RETRY_DELAYS_MS = [250, 1_000] as const

const AppLayout = lazy(() =>
  import("@/components/layout/app-layout").then((module) => ({
    default: module.AppLayout,
  })),
)
const CreateCaseDialog = lazy(() =>
  import("@/components/case/create-case-dialog").then((module) => ({
    default: module.CreateCaseDialog,
  })),
)

async function withTimeout<T>(promise: Promise<T>, fallback: T, timeoutMs = INIT_TIMEOUT_MS): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  const timeoutPromise = new Promise<T>((resolve) => {
    timeoutId = setTimeout(() => resolve(fallback), timeoutMs)
  })

  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId)
    }
  }
}

async function loadLlmConfigWithRetry() {
  let lastError: unknown
  for (let attempt = 0; attempt <= LLM_CONFIG_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await loadLlmConfig()
    } catch (error) {
      lastError = error
      const delayMs = LLM_CONFIG_RETRY_DELAYS_MS[attempt]
      if (delayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }
  throw lastError
}

function AuthenticatedApp() {
  const currentCase = useAppStore((s) => s.currentCase)
  const setCurrentCase = useAppStore((s) => s.setCurrentCase)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const setFileContent = useAppStore((s) => s.setFileContent)
  const setSearchQuery = useAppStore((s) => s.setSearchQuery)
  const setContractReviewFile = useAppStore((s) => s.setContractReviewFile)
  const setDocumentDesensitizationFile = useAppStore((s) => s.setDocumentDesensitizationFile)
  const skillReloadToken = useAppStore((s) => s.skillReloadToken)
  const notifySkillsChanged = useAppStore((s) => s.notifySkillsChanged)
  const { runSkill } = useRunSkill()
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [openCaseError, setOpenCaseError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const caseOpenGenerationRef = useRef(0)

  function collectFilePaths(nodes: FileNode[], paths = new Set<string>()): Set<string> {
    for (const node of nodes) {
      if (node.is_dir) {
        collectFilePaths(node.children ?? [], paths)
      } else {
        paths.add(normalizePath(node.path))
      }
    }
    return paths
  }

  async function flushCurrentWorkspaceSession() {
    const state = useAppStore.getState()
    if (state.currentCase && state.workspaceSessionCasePath) {
      const normalizedCasePath = normalizeWorkspaceCasePath(state.currentCase.path)
      if (normalizedCasePath === state.workspaceSessionCasePath) {
        void queueWorkspaceSessionSave(state.currentCase.path, {
          version: 1,
          tabs: state.workspaceTabs,
          activeTabId: state.activeWorkspaceTabId,
        }).catch((error) => {
          console.error("Failed to save current workspace session:", error)
        })
      }
    }
    await flushWorkspacePersistence()
  }

  useEffect(() => {
    return setupAutoSave()
  }, [])

  useEffect(() => {
    let disposed = false
    let cleanup: (() => void) | undefined
    void setupMainAssistantWindowBridge().then((nextCleanup) => {
      if (disposed) {
        nextCleanup()
        return
      }
      cleanup = nextCleanup
    })
    return () => {
      disposed = true
      cleanup?.()
    }
  }, [])

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (getDirtyDocuments().length === 0) {
        return
      }
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", handleBeforeUnload)
    return () => window.removeEventListener("beforeunload", handleBeforeUnload)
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
      showErrorToast(error, { operation: "技能加载" })
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function syncSkills() {
      const skillErrors: string[] = []

      try {
        const userResult = await loadExternalSkills({ scope: "user" })
        if (cancelled) {
          return
        }
        await setExternalSkills("user", userResult.skills)
        setExternalSkillLoadErrors("user", userResult.errors)
        skillErrors.push(...userResult.errors.map((error) => error.message))
      } catch (error) {
        const message = `无法获取用户目录，已跳过用户级技能：${error instanceof Error ? error.message : String(error)}`
        setExternalSkillLoadErrors("user", [
          {
            source: "user",
            skillPath: "",
            message,
          },
        ])
        skillErrors.push(message)
      }

      const activeCase = useAppStore.getState().currentCase

      if (activeCase) {
        const caseResult = await loadExternalSkills({
          scope: "case",
          casePath: activeCase.path,
        })
        if (cancelled) {
          return
        }
        await setExternalSkills("case", caseResult.skills)
        setExternalSkillLoadErrors("case", caseResult.errors)
        skillErrors.push(...caseResult.errors.map((error) => error.message))
      } else {
        await setExternalSkills("case", [])
        setExternalSkillLoadErrors("case", [])
      }

      if (cancelled) {
        return
      }

      notifySkillsChanged()

      for (const error of skillErrors) {
        showErrorToast(error, { operation: "技能加载" })
      }
    }

    void syncSkills()

    return () => {
      cancelled = true
    }
  }, [currentCase?.path, notifySkillsChanged, skillReloadToken])

  useEffect(() => {
    let cancelled = false

    async function init() {
      setLoading(true)
      try {
        const [savedConfig, savedPanelLayout, lastCase] = await Promise.all([
          loadLlmConfigWithRetry().catch((error) => {
            if (!cancelled) {
              showErrorToast(error, { operation: "加载 API 配置" })
            }
            return null
          }),
          withTimeout(loadPanelLayoutState(), null),
          withTimeout(getLastCase(), null),
        ])

        if (cancelled) {
          return
        }

        if (savedConfig) {
          useAppStore.getState().setLlmConfig(savedConfig)
        }
        if (savedPanelLayout !== null) {
          useAppStore.getState().setPanelLayoutState(savedPanelLayout)
        }

        if (lastCase) {
          void (async () => {
            try {
              const nextCase = await withTimeout(openCase(lastCase.path), null)
              if (!nextCase || cancelled) {
                return
              }
              await handleCaseOpened(nextCase)
            } catch {
              // Ignore missing case.
            }
          })()
        }
      } catch {
        // Ignore init errors and continue to the welcome screen.
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }
    void init()

    return () => {
      cancelled = true
    }
  }, [])

  async function handleCaseOpened(nextCase: Case) {
    const previousCase = useAppStore.getState().currentCase
    if (
      previousCase
      && previousCase.path !== nextCase.path
      && !confirmDiscardDirtyDocuments({ casePath: previousCase.path })
    ) {
      return
    }
    await flushCurrentWorkspaceSession()
    const generation = ++caseOpenGenerationRef.current
    setCurrentCase(nextCase)
    useAppStore.getState().resetWorkspaceSession()
    setSelectedFile(null)
    setFileContent("")
    setSearchQuery("")
    setContractReviewFile(null)
    setDocumentDesensitizationFile(null)
    setFileTree([])
    useChatStore.getState().reset()
    await saveLastCase(nextCase)

    const isCurrentRequest = () => (
      caseOpenGenerationRef.current === generation &&
      useAppStore.getState().currentCase?.path === nextCase.path
    )
    if (!isCurrentRequest()) {
      return
    }

    try {
      await ensureCaseSubdirs(nextCase.path)
      const [tree, savedWorkspace] = await Promise.all([
        listDirectory(nextCase.path),
        loadWorkspaceSession(nextCase.path),
      ])
      if (isCurrentRequest()) {
        setFileTree(tree)
        const filePaths = collectFilePaths(tree)
        const workspaceSession = await normalizeWorkspaceSession(
          savedWorkspace,
          (path) => filePaths.has(normalizePath(path)),
        )
        if (isCurrentRequest()) {
          useAppStore.getState().restoreWorkspaceSession(nextCase.path, workspaceSession)
        }
      }
    } catch (err) {
      console.error("Failed to load file tree:", err)
      if (isCurrentRequest()) {
        useAppStore.getState().resetWorkspaceSession(nextCase.path)
      }
    }

    try {
      const savedChat = await loadChatHistory(nextCase.path)
      if (!isCurrentRequest()) {
        return
      }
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
      if (isCurrentRequest()) {
        useChatStore.getState().reset()
      }
    }
  }

  async function handleSelectRecent(targetCase: Case) {
    try {
      const validated = await openCase(targetCase.path)
      await handleCaseOpened(validated)
    } catch (err) {
      setOpenCaseError(err instanceof Error ? err.message : String(err))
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
      setOpenCaseError(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleSwitchCase() {
    const activeCase = useAppStore.getState().currentCase
    if (
      activeCase
      && !confirmDiscardDirtyDocuments({ casePath: activeCase.path })
    ) {
      return
    }
    await flushCurrentWorkspaceSession()
    caseOpenGenerationRef.current += 1
    setCurrentCase(null)
    setFileTree([])
    setSelectedFile(null)
    setFileContent("")
    useAppStore.getState().resetWorkspaceSession()
    setSearchQuery("")
    setContractReviewFile(null)
    setDocumentDesensitizationFile(null)
    useChatStore.getState().reset()
  }

  if (loading) {
    return (
      <AppLoadingScreen
        title="正在恢复工作台"
        description="正在读取配置、最近案件与本地工作区状态。"
      />
    )
  }

  if (!currentCase) {
    return (
      <>
        <WelcomeScreen
          onCreateCase={() => setShowCreateDialog(true)}
          onOpenCase={handleOpenCase}
          onSelectCase={handleSelectRecent}
        />
        {showCreateDialog ? (
          <Suspense fallback={null}>
            <CreateCaseDialog
              open={showCreateDialog}
              onOpenChange={setShowCreateDialog}
              onCreated={handleCaseOpened}
            />
          </Suspense>
        ) : null}
        <AlertDialog
          open={openCaseError !== null}
          onOpenChange={(next) => {
            if (!next) setOpenCaseError(null)
          }}
        >
          <AlertDialogContent size="md">
            <AlertDialogHeader>
              <div className="flex items-start gap-3 pr-2">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                  <CircleAlert className="size-4.5" aria-hidden="true" />
                </div>
                <div className="min-w-0 pt-0.5">
                  <AlertDialogTitle>无法打开案件</AlertDialogTitle>
                  <AlertDialogDescription className="mt-2 whitespace-pre-line break-words leading-5">
                    {openCaseError ?? ""}
                  </AlertDialogDescription>
                </div>
              </div>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction variant="default" onClick={() => setOpenCaseError(null)}>
                知道了
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </>
    )
  }

  return (
    <>
      <Suspense
        fallback={
          <AppLoadingScreen
            title="正在打开案件工作区"
            description="正在载入案件概览、材料与工作台组件。"
          />
        }
      >
        <AppLayout onSwitchCase={handleSwitchCase} />
      </Suspense>
      {showCreateDialog ? (
        <Suspense fallback={null}>
          <CreateCaseDialog
            open={showCreateDialog}
            onOpenChange={setShowCreateDialog}
            onCreated={handleCaseOpened}
          />
        </Suspense>
      ) : null}
    </>
  )
}

function App() {
  const [developmentCredentialsReady, setDevelopmentCredentialsReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    void prepareDevelopmentCredentials()
      .then((result) => {
        if (cancelled) return
        if (result.kind === "restored") {
          if (result.failedCount === 0) {
            showToast(`已恢复 ${result.restoredCount} 项开发凭据`, "success")
          } else {
            showToast(
              `已恢复 ${result.restoredCount} 项开发凭据，${result.failedCount} 项未获钥匙串授权`,
              "warning",
            )
          }
        } else if (result.kind === "failed") {
          showToast(`开发凭据恢复失败：${result.message}`, "warning")
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDevelopmentCredentialsReady(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    function onKeyRotated(event: Event) {
      const detail = (event as CustomEvent<{ source?: "local" | "remote" }>).detail
      if (detail?.source === "remote") {
        showToast("检测到 API Key 已在其他设备更新,已自动同步,请重新发送", "info")
      }
    }

    window.addEventListener("auth:key-rotated", onKeyRotated)
    return () => window.removeEventListener("auth:key-rotated", onKeyRotated)
  }, [])

  useEffect(() => {
    if (!import.meta.env.PROD) {
      return
    }

    let cancelled = false
    const timer = window.setTimeout(() => {
      void (async () => {
        if (cancelled) {
          return
        }

        const store = useUpdateStore.getState()
        if (store.state.kind !== "idle") {
          return
        }

        store.setState({ kind: "checking" })

        try {
          const result = await checkForUpdate()
          if (cancelled) {
            return
          }

          if (!result) {
            store.setState({ kind: "up_to_date", checkedAt: Date.now() })
            return
          }

          store.setState({ kind: "available", available: result })
          if (!result.meta.mandatoryActive) {
            showToast(`发现新版本 ${result.update.version}，可在「设置 → 关于与更新」中安装`, "info")
          }
        } catch (error) {
          if (cancelled) {
            return
          }

          const message = error instanceof Error ? error.message : String(error)
          console.warn("[updater] startup check failed:", message)
          store.setState({ kind: "idle" })
        }
      })()
    }, STARTUP_UPDATE_CHECK_DELAY_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  if (!developmentCredentialsReady) {
    return (
      <AppLoadingScreen
        title="正在准备安全环境"
        description="正在连接本机凭据与应用配置。"
      />
    )
  }

  return (
    <TooltipProvider delay={300}>
      <Toaster />
      <AuthGate>
        <AuthenticatedApp />
      </AuthGate>
      <LoginDialog />
      <ToolBudgetDialog />
      <MandatoryUpdateDialog />
    </TooltipProvider>
  )
}

export default App
