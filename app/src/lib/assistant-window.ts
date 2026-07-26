import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event"
import { WebviewWindow } from "@tauri-apps/api/webviewWindow"
import { getCurrentWindow } from "@tauri-apps/api/window"
import type { Case } from "@/types/case"
import {
  useChatStore,
  type Conversation,
  type DisplayMessage,
  type MessageReference,
} from "@/stores/chat-store"
import type { RenderedSkillExecution } from "@/lib/skill-runner"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"
import { flushWorkspacePersistence } from "@/lib/workspace-persistence-queue"

export const ASSISTANT_WINDOW_LABEL = "assistant"
export const ASSISTANT_WINDOW_READY_EVENT = "assistant-window:ready"
export const ASSISTANT_WINDOW_CONTEXT_EVENT = "assistant-window:context"
export const ASSISTANT_WINDOW_MENTION_STATE_EVENT = "assistant-window:mention-state"
export const ASSISTANT_WINDOW_RUN_SKILL_EVENT = "assistant-window:run-skill"
export const ASSISTANT_WINDOW_RUN_SKILL_RESULT_EVENT = "assistant-window:run-skill-result"
export const ASSISTANT_WINDOW_DOCK_EVENT = "assistant-window:dock-to-main"

export interface AssistantChatSnapshot {
  casePath: string | null
  conversations: Conversation[]
  messages: DisplayMessage[]
  activeConversationId: string | null
}

export interface AssistantMentionState {
  chatMentionMultiSelect: boolean
  pendingChatMentions: MessageReference[]
}

export interface AssistantWindowContext extends AssistantMentionState {
  currentCase: Case | null
  chatSnapshot?: AssistantChatSnapshot
}

export interface AssistantSkillRunRequest {
  requestId: string
  casePath: string
  execution: RenderedSkillExecution
}

export interface AssistantSkillRunResult {
  requestId: string
  status: "accepted" | "rejected"
  message?: string
}

let assistantWindowCreation: Promise<WebviewWindow> | null = null
let assistantWindowReady = false
let pendingSkillRunRequest: AssistantSkillRunRequest | null = null

function currentAssistantChatSnapshot(): AssistantChatSnapshot | null {
  const appState = useAppStore.getState()
  const chatState = useChatStore.getState()
  const currentCasePath = appState.currentCase
    ? normalizeWorkspaceCasePath(appState.currentCase.path)
    : null
  const persistenceCasePath = chatState.persistenceCasePath
    ? normalizeWorkspaceCasePath(chatState.persistenceCasePath)
    : null
  if (
    !chatState.persistenceReady
    || !chatState.persistenceCasePath
    || currentCasePath !== persistenceCasePath
  ) {
    return null
  }

  return {
    casePath: chatState.persistenceCasePath,
    conversations: chatState.conversations,
    messages: chatState.messages,
    activeConversationId: chatState.activeConversationId,
  }
}

function currentAssistantContext(includeChatSnapshot: boolean): AssistantWindowContext {
  const state = useAppStore.getState()
  const chatSnapshot = includeChatSnapshot ? currentAssistantChatSnapshot() : null
  return {
    currentCase: state.currentCase,
    chatMentionMultiSelect: state.chatMentionMultiSelect,
    pendingChatMentions: state.pendingChatMentions.map((mention) => ({ ...mention })),
    ...(chatSnapshot ? { chatSnapshot } : {}),
  }
}

export function applyAssistantChatSnapshot(snapshot: AssistantChatSnapshot): boolean {
  const currentCase = useAppStore.getState().currentCase
  const currentCasePath = currentCase
    ? normalizeWorkspaceCasePath(currentCase.path)
    : null
  const snapshotCasePath = snapshot.casePath
    ? normalizeWorkspaceCasePath(snapshot.casePath)
    : null
  if (currentCasePath !== snapshotCasePath) {
    return false
  }

  if (!snapshot.casePath) {
    return false
  }

  useChatStore.getState().hydrateCaseHistory(
    snapshot.casePath,
    snapshot.conversations,
    snapshot.messages,
    snapshot.activeConversationId,
  )
  return true
}

function areMentionListsEqual(
  left: readonly MessageReference[],
  right: readonly MessageReference[],
): boolean {
  return left.length === right.length && left.every((mention, index) => {
    const candidate = right[index]
    return candidate !== undefined
      && mention.title === candidate.title
      && mention.path === candidate.path
      && mention.kind === candidate.kind
  })
}

export function applyAssistantWindowContextState(
  context: AssistantWindowContext,
): { caseChanged: boolean } {
  const current = useAppStore.getState()
  const previousCasePath = current.currentCase
    ? normalizeWorkspaceCasePath(current.currentCase.path)
    : null
  const nextCasePath = context.currentCase
    ? normalizeWorkspaceCasePath(context.currentCase.path)
    : null
  const caseChanged = previousCasePath !== nextCasePath
  const normalizedMentions = context.currentCase
    ? (context.chatMentionMultiSelect
        ? context.pendingChatMentions
        : context.pendingChatMentions.slice(-1))
    : []
  const nextMentions = areMentionListsEqual(
    current.pendingChatMentions,
    normalizedMentions,
  )
    ? current.pendingChatMentions
    : normalizedMentions.map((mention) => ({ ...mention }))

  // Apply the case and its references atomically. Calling setCurrentCase() after
  // setting the references would clear them during first-open/case-switch flows.
  useAppStore.setState({
    currentCase: context.currentCase,
    chatMentionMultiSelect: context.chatMentionMultiSelect,
    pendingChatMentions: nextMentions,
    ...(caseChanged ? { workspaceSessionCasePath: null } : {}),
  })

  return { caseChanged }
}

async function focusAssistantWindow(window: WebviewWindow) {
  if (await window.isMinimized()) {
    await window.unminimize()
  }
  await window.show()
  await window.setFocus()
}

async function flushAssistantLayoutPersistence(): Promise<void> {
  try {
    await flushWorkspacePersistence()
  } catch (error) {
    showErrorToast(error, { operation: "同步 AI 助手布局" })
  }
}

async function createAssistantWindow(): Promise<WebviewWindow> {
  assistantWindowReady = false
  const window = new WebviewWindow(ASSISTANT_WINDOW_LABEL, {
    url: "index.html?window=assistant",
    title: "AI 办案助手 - ZhenGuo.ai",
    width: 980,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    center: true,
    resizable: true,
    visible: false,
  })

  return new Promise((resolve, reject) => {
    void window.once("tauri://created", () => resolve(window))
    void window.once<unknown>("tauri://error", (event) => reject(event.payload))
  })
}

async function getOrCreateAssistantWindow(): Promise<WebviewWindow> {
  const existing = await WebviewWindow.getByLabel(ASSISTANT_WINDOW_LABEL)
  if (existing) {
    return existing
  }

  if (!assistantWindowCreation) {
    assistantWindowCreation = createAssistantWindow().finally(() => {
      assistantWindowCreation = null
    })
  }
  return assistantWindowCreation
}

export async function syncAssistantWindowContext(includeChatSnapshot = false): Promise<void> {
  const existing = await WebviewWindow.getByLabel(ASSISTANT_WINDOW_LABEL)
  if (!existing) {
    return
  }
  await emitTo(
    ASSISTANT_WINDOW_LABEL,
    ASSISTANT_WINDOW_CONTEXT_EVENT,
    currentAssistantContext(includeChatSnapshot),
  )
}

export async function openAssistantWindow(): Promise<boolean> {
  try {
    const alreadyFloating = useAppStore.getState().assistantWindowFloating
    const window = await getOrCreateAssistantWindow()
    await focusAssistantWindow(window)
    if (!alreadyFloating) {
      await syncAssistantWindowContext(true)
    }
    useAppStore.getState().setAssistantWindowFloating(true)
    return true
  } catch (error) {
    showErrorToast(error, { operation: "打开 AI 助手" })
    return false
  }
}

export async function dockAssistantWindowToMain(): Promise<boolean> {
  if (useChatStore.getState().isStreaming) {
    showToast("请等待当前回复完成后再缩小助手窗口。", "warning")
    return false
  }

  try {
    await flushAssistantLayoutPersistence()
    const chatSnapshot = currentAssistantChatSnapshot()
    if (!chatSnapshot) {
      showToast("当前案件的聊天历史尚未加载完成，请稍后重试。", "warning")
      return false
    }
    await emitTo("main", ASSISTANT_WINDOW_DOCK_EVENT, chatSnapshot)
    await getCurrentWindow().hide()
    return true
  } catch (error) {
    showErrorToast(error, { operation: "缩小 AI 助手" })
    return false
  }
}

export async function restoreAssistantWindowFromMain(): Promise<boolean> {
  if (useChatStore.getState().isStreaming) {
    showToast("请等待当前回复完成后再还原独立助手窗口。", "warning")
    return false
  }
  await flushAssistantLayoutPersistence()
  return openAssistantWindow()
}

export function createAssistantSkillRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `skill-${crypto.randomUUID()}`
  }
  return `skill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

async function emitPendingSkillRunRequest(): Promise<void> {
  if (!assistantWindowReady || !pendingSkillRunRequest) {
    return
  }

  const request = pendingSkillRunRequest
  pendingSkillRunRequest = null
  await emitTo(ASSISTANT_WINDOW_LABEL, ASSISTANT_WINDOW_RUN_SKILL_EVENT, request)
}

export async function runSkillInAssistantWindow(
  request: AssistantSkillRunRequest,
): Promise<boolean> {
  if (pendingSkillRunRequest) {
    showToast("已有技能正在等待助手就绪，请稍后再试。", "warning")
    return false
  }

  const opened = await openAssistantWindow()
  if (!opened) {
    return false
  }

  pendingSkillRunRequest = {
    ...request,
    casePath: normalizeWorkspaceCasePath(request.casePath),
  }
  try {
    await emitPendingSkillRunRequest()
    return true
  } catch (error) {
    pendingSkillRunRequest = null
    showErrorToast(error, { operation: "运行技能" })
    return false
  }
}

export async function setupMainAssistantWindowBridge(): Promise<() => void> {
  const unlistenReady = await listen(ASSISTANT_WINDOW_READY_EVENT, () => {
    assistantWindowReady = true
    void syncAssistantWindowContext(true)
      .then(emitPendingSkillRunRequest)
      .catch((error) => showErrorToast(error, { operation: "同步 AI 助手" }))
  })
  const unlistenMentionState = await listen<AssistantMentionState>(
    ASSISTANT_WINDOW_MENTION_STATE_EVENT,
    (event) => {
      const current = useAppStore.getState()
      const nextMentions = event.payload.pendingChatMentions.map((mention) => ({ ...mention }))
      if (
        current.chatMentionMultiSelect === event.payload.chatMentionMultiSelect
        && areMentionListsEqual(current.pendingChatMentions, nextMentions)
      ) {
        return
      }

      useAppStore.setState({
        chatMentionMultiSelect: event.payload.chatMentionMultiSelect,
        pendingChatMentions: event.payload.chatMentionMultiSelect
          ? nextMentions
          : nextMentions.slice(-1),
      })
    },
  )
  const unlistenSkillResult = await listen<AssistantSkillRunResult>(
    ASSISTANT_WINDOW_RUN_SKILL_RESULT_EVENT,
    (event) => {
      if (event.payload.status === "rejected") {
        showToast(event.payload.message ?? "助手未接受技能运行请求。", "warning")
      }
    },
  )
  const unlistenDock = await listen<AssistantChatSnapshot>(
    ASSISTANT_WINDOW_DOCK_EVENT,
    (event) => {
      if (!applyAssistantChatSnapshot(event.payload)) {
        showToast("助手窗口与当前案件不一致，未切换对话。", "warning")
        return
      }

      useAppStore.getState().setAssistantWindowFloating(false)
      useAppStore.getState().openWorkspaceView("assistant")
      const mainWindow = getCurrentWindow()
      void (async () => {
        if (await mainWindow.isMinimized()) {
          await mainWindow.unminimize()
        }
        await mainWindow.show()
        await mainWindow.setFocus()
      })().catch((error) => {
        showErrorToast(error, { operation: "还原主窗口" })
      })
    },
  )
  const unsubscribeStore = useAppStore.subscribe((state, previous) => {
    if (
      state.currentCase !== previous.currentCase
      || state.pendingChatMentions !== previous.pendingChatMentions
      || state.chatMentionMultiSelect !== previous.chatMentionMultiSelect
    ) {
      void syncAssistantWindowContext()
    }
  })

  return () => {
    unlistenReady()
    unlistenMentionState()
    unlistenSkillResult()
    unlistenDock()
    unsubscribeStore()
  }
}

export function listenForAssistantWindowContext(
  handler: (context: AssistantWindowContext) => void | Promise<void>,
): Promise<UnlistenFn> {
  return listen<AssistantWindowContext>(ASSISTANT_WINDOW_CONTEXT_EVENT, (event) => {
    void handler(event.payload)
  })
}

export function listenForAssistantSkillRun(
  handler: (request: AssistantSkillRunRequest) => void | Promise<void>,
): Promise<UnlistenFn> {
  return listen<AssistantSkillRunRequest>(ASSISTANT_WINDOW_RUN_SKILL_EVENT, (event) => {
    void handler(event.payload)
  })
}

export function notifyAssistantWindowReady(): Promise<void> {
  return emitTo("main", ASSISTANT_WINDOW_READY_EVENT)
}

export function notifyAssistantSkillRunResult(
  result: AssistantSkillRunResult,
): Promise<void> {
  return emitTo("main", ASSISTANT_WINDOW_RUN_SKILL_RESULT_EVENT, result)
}

export function notifyAssistantMentionStateChanged(
  state: AssistantMentionState,
): Promise<void> {
  return emitTo("main", ASSISTANT_WINDOW_MENTION_STATE_EVENT, {
    chatMentionMultiSelect: state.chatMentionMultiSelect,
    pendingChatMentions: state.pendingChatMentions.map((mention) => ({ ...mention })),
  })
}

export function hideAssistantWindowOnClose(): Promise<UnlistenFn> {
  const window = getCurrentWindow()
  return window.onCloseRequested(async (event) => {
    event.preventDefault()
    await dockAssistantWindowToMain()
  })
}
