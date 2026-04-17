import { useChatStore } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { saveChatHistory } from "./persist"

let chatTimer: ReturnType<typeof setTimeout> | null = null

export function setupAutoSave(): void {
  useChatStore.subscribe((state) => {
    if (state.isStreaming) return
    if (chatTimer) clearTimeout(chatTimer)
    chatTimer = setTimeout(() => {
      const currentCase = useAppStore.getState().currentCase
      if (currentCase) {
        saveChatHistory(currentCase.path, state.conversations, state.messages).catch(() => {})
      }
    }, 2000)
  })
}
