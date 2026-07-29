import { useChatStore } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"
import { saveChatHistory } from "./persist"

const SAVE_DELAY_MS = 2000

export function setupAutoSave(): () => void {
  const timersByCase = new Map<string, ReturnType<typeof setTimeout>>()
  const writeQueuesByCase = new Map<string, Promise<void>>()

  const unsubscribe = useChatStore.subscribe((state) => {
    if (
      state.isStreaming
      || !state.persistenceReady
      || !state.persistenceCasePath
      || state.persistenceRevision === state.persistedRevision
    ) {
      return
    }

    const currentCase = useAppStore.getState().currentCase
    if (!currentCase) return
    if (
      normalizeWorkspaceCasePath(currentCase.path)
      !== normalizeWorkspaceCasePath(state.persistenceCasePath)
    ) {
      return
    }

    const casePath = state.persistenceCasePath
    const generation = state.persistenceGeneration
    const revision = state.persistenceRevision
    const conversations = [...state.conversations]
    const messages = [...state.messages]
    const conversationRevisions = { ...state.conversationRevisions }
    const manifestRevision = state.manifestRevision
    const conversationIdsToWrite = state.loadedConversationIds.filter(
      (conversationId) =>
        (conversationRevisions[conversationId] ?? 0)
        > (state.persistedConversationRevisions[conversationId] ?? 0),
    )
    const savedConversationRevisions = Object.fromEntries(
      conversationIdsToWrite.map((conversationId) => [
        conversationId,
        conversationRevisions[conversationId] ?? 0,
      ]),
    )
    const existingTimer = timersByCase.get(casePath)
    if (existingTimer) clearTimeout(existingTimer)

    const timer = setTimeout(() => {
      timersByCase.delete(casePath)
      const previous = writeQueuesByCase.get(casePath) ?? Promise.resolve()
      const next = previous
        .catch(() => {})
        .then(() => saveChatHistory(casePath, conversations, messages, {
          activeConversationId: state.activeConversationId ?? null,
          compactionCheckpoints: { ...(state.compactionCheckpoints ?? {}) },
          loadedConversationIds: state.loadedConversationIds
            ? [...state.loadedConversationIds]
            : conversations.map((conversation) => conversation.id),
          conversationIdsToWrite,
        }))
        .then(() => {
          useChatStore.getState().markPersistenceSaved(
            casePath,
            generation,
            revision,
            savedConversationRevisions,
            manifestRevision,
          )
        })
        .catch((error) => {
          console.warn(`Failed to auto-save chat for ${casePath}:`, error)
        })
      writeQueuesByCase.set(casePath, next)
      void next.finally(() => {
        if (writeQueuesByCase.get(casePath) === next) {
          writeQueuesByCase.delete(casePath)
        }
      })
    }, SAVE_DELAY_MS)
    timersByCase.set(casePath, timer)
  })

  return () => {
    unsubscribe()
    for (const timer of timersByCase.values()) {
      clearTimeout(timer)
    }
    timersByCase.clear()
  }
}
