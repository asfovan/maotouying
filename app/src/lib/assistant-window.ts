import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event"
import { WebviewWindow } from "@tauri-apps/api/webviewWindow"
import { getCurrentWindow } from "@tauri-apps/api/window"
import type { Case } from "@/types/case"
import type { MessageReference } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast } from "@/stores/toast-store"
import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"

export const ASSISTANT_WINDOW_LABEL = "assistant"
export const ASSISTANT_WINDOW_READY_EVENT = "assistant-window:ready"
export const ASSISTANT_WINDOW_CONTEXT_EVENT = "assistant-window:context"
export const ASSISTANT_WINDOW_MENTION_STATE_EVENT = "assistant-window:mention-state"

export interface AssistantMentionState {
  chatMentionMultiSelect: boolean
  pendingChatMentions: MessageReference[]
}

export interface AssistantWindowContext extends AssistantMentionState {
  currentCase: Case | null
}

let assistantWindowCreation: Promise<WebviewWindow> | null = null

function currentAssistantContext(): AssistantWindowContext {
  const state = useAppStore.getState()
  return {
    currentCase: state.currentCase,
    chatMentionMultiSelect: state.chatMentionMultiSelect,
    pendingChatMentions: state.pendingChatMentions.map((mention) => ({ ...mention })),
  }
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

async function createAssistantWindow(): Promise<WebviewWindow> {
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

export async function syncAssistantWindowContext(): Promise<void> {
  const existing = await WebviewWindow.getByLabel(ASSISTANT_WINDOW_LABEL)
  if (!existing) {
    return
  }
  await emitTo(
    ASSISTANT_WINDOW_LABEL,
    ASSISTANT_WINDOW_CONTEXT_EVENT,
    currentAssistantContext(),
  )
}

export async function openAssistantWindow(): Promise<boolean> {
  try {
    const window = await getOrCreateAssistantWindow()
    await focusAssistantWindow(window)
    await syncAssistantWindowContext()
    return true
  } catch (error) {
    showErrorToast(error, { operation: "打开 AI 助手" })
    return false
  }
}

export async function setupMainAssistantWindowBridge(): Promise<() => void> {
  const unlistenReady = await listen(ASSISTANT_WINDOW_READY_EVENT, () => {
    void syncAssistantWindowContext()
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

export function notifyAssistantWindowReady(): Promise<void> {
  return emitTo("main", ASSISTANT_WINDOW_READY_EVENT)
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
    await window.hide()
  })
}
