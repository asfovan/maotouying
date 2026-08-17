import { lazy, Suspense, useState, useEffect, useRef } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { CircleAlert } from "lucide-react"
import { DEFAULT_LLM_CONFIG, useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { ensureCaseSubdirs, listDirectory, openCase } from "@/commands/fs"
import {
  getLastCase,
  loadLlmConfig,
  loadPanelLayoutState,
  loadWorkspaceSession,
  queueWorkspaceSessionSave,
  saveLastCase,
  saveLlmConfig,
} from "@/lib/project-store"
import { loadChatHistory } from "@/lib/persist"
import { setupAutoSave } from "@/lib/auto-save"
import {
  confirmDiscardDirtyDocuments,
  getDirtyDocuments,
} from "@/stores/editor-session-store"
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
import { MandatoryUpdateDialog } from "@/components/update/mandatory-update-dialog"
import { checkForUpdate } from "@/lib/updater"
import { useUpdateStore } from "@/stores/update-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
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
import { useSkillCatalogStore } from "@/stores/skill-catalog-store"
import { useAuthStore } from "@/stores/auth-store"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"
import {
  hydrateModelCatalogFromCache,
  reconcileLlmConfigWithModelCatalog,
  useModelCatalog,
  warmModelCatalog,
} from "@/hooks/use-model-catalog"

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

async function loadLlmConfigWithRetry(userId: number) {
  let lastError: unknown
  for (let attempt = 0; attempt <= LLM_CONFIG_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await loadLlmConfig(userId)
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
  const modelCatalog = useModelCatalog()
  const authUserId = useAuthStore((state) => state.user?.id ?? null)
  const authStatus = useAuthStore((state) => state.status)
  const authGeneration = useAuthStore((state) => state.generation)
  const currentCase = useAppStore((s) => s.currentCase)
  const setCurrentCase = useAppStore((s) => s.setCurrentCase)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const setFileContent = useAppStore((s) => s.setFileContent)
  const setSearchQuery = useAppStore((s) => s.setSearchQuery)
  const setContractReviewFile = useAppStore((s) => s.setContractReviewFile)
  const setDocumentDesensitizationFile = useAppStore((s) => s.setDocumentDesensitizationFile)
  const refreshSkills = useSkillCatalogStore((state) => state.refresh)
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [openCaseError, setOpenCaseError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [llmConfigReady, setLlmConfigReady] = useState(false)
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
          version: 2,
          panes: state.workspacePanes,
          focusedPaneId: state.focusedWorkspacePaneId,
          splitLayout: state.workspaceSplitLayout,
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
    void refreshSkills()
  }, [refreshSkills])

  useEffect(() => {
    if (authUserId === null) {
      if (useDocumentDesensitizationStore.getState().globalConfigUserId !== null) {
        useDocumentDesensitizationStore.getState().clearForAccountChange()
      }
      return
    }
    void useDocumentDesensitizationStore.getState().loadGlobalConfig(authUserId)
  }, [authUserId])

  useEffect(() => {
    let cancelled = false

    async function init() {
      if (authUserId === null) {
        return
      }
      setLoading(true)
      setLlmConfigReady(false)
      let configReady = false
      try {
        await hydrateModelCatalogFromCache()
        if (cancelled) return
        void warmModelCatalog()
        useAppStore.getState().setLlmConfig({
          ...DEFAULT_LLM_CONFIG,
          apiKeys: { ...DEFAULT_LLM_CONFIG.apiKeys },
          baiduOcr: { ...DEFAULT_LLM_CONFIG.baiduOcr },
        })
        const [llmConfigResult, savedPanelLayout, lastCase] = await Promise.all([
          loadLlmConfigWithRetry(authUserId).then(
            (config) => ({ ok: true as const, config }),
            (error) => {
              if (!cancelled) {
                showErrorToast(error, { operation: "加载 API 配置" })
                useAuthStore.setState({
                  managedKeySyncStatus: "error",
                  managedKeySyncError: "本账号的模型配置加载失败，请重试。",
                })
              }
              return { ok: false as const, config: null }
            },
          ),
          withTimeout(loadPanelLayoutState(), null),
          withTimeout(getLastCase(), null),
        ])

        if (cancelled) {
          return
        }

        configReady = llmConfigResult.ok
        if (llmConfigResult.config) {
          useAppStore.getState().setLlmConfig(llmConfigResult.config)
        }
        if (savedPanelLayout !== null) {
          useAppStore.getState().setPanelLayoutState({
            ...savedPanelLayout,
            leftCollapsed: false,
          })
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
          setLlmConfigReady(configReady)
          setLoading(false)
        }
      }
    }
    void init()

    return () => {
      cancelled = true
    }
  }, [authUserId])

  useEffect(() => {
    if (!llmConfigReady || authStatus !== "authenticated" || authUserId === null) return

    const current = useAppStore.getState().llmConfig
    const next = reconcileLlmConfigWithModelCatalog(current)
    if (next === current) return

    useAppStore.getState().setLlmConfig(next)
    void saveLlmConfig(authUserId, next).catch((error) => {
      showErrorToast(error, { operation: "保存模型目录调整" })
    })
  }, [
    authStatus,
    authUserId,
    llmConfigReady,
    modelCatalog.source,
    modelCatalog.updatedAt,
  ])

  useEffect(() => {
    if (llmConfigReady && authStatus === "authenticated" && authUserId !== null) {
      void useAuthStore.getState().syncActiveKey()
    }
  }, [authGeneration, authStatus, authUserId, llmConfigReady])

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
    useChatStore.getState().reset()
    setCurrentCase(nextCase)
    useAppStore.getState().resetWorkspaceSession()
    setSelectedFile(null)
    setFileContent("")
    setSearchQuery("")
    setContractReviewFile(null)
    setDocumentDesensitizationFile(null)
    useDocumentDesensitizationStore.getState().resetToHome()
    setFileTree([])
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
      useChatStore.getState().hydrateCaseHistory(
        nextCase.path,
        savedChat.conversations,
        savedChat.messages,
        savedChat.activeConversationId,
        savedChat.compactionCheckpoints,
        savedChat.loadedConversationIds,
      )
    } catch (error) {
      if (isCurrentRequest()) {
        showErrorToast(error, { operation: "加载聊天历史" })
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
    useChatStore.getState().reset()
    setCurrentCase(null)
    setFileTree([])
    setSelectedFile(null)
    setFileContent("")
    useAppStore.getState().resetWorkspaceSession()
    setSearchQuery("")
    setContractReviewFile(null)
    setDocumentDesensitizationFile(null)
    useDocumentDesensitizationStore.getState().resetToHome()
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
          if (result.restoredCount === 0) {
            showToast(
              result.failedCount > 0
                ? `未能同步开发凭据，${result.failedCount} 项未获钥匙串授权`
                : "未找到可同步的正式版凭据",
              "warning",
            )
          } else if (result.failedCount === 0) {
            showToast(`已同步 ${result.restoredCount} 项开发凭据`, "success")
          } else {
            showToast(
              `已同步 ${result.restoredCount} 项开发凭据，${result.failedCount} 项未获钥匙串授权`,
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
      <MandatoryUpdateDialog />
    </TooltipProvider>
  )
}

export default App
