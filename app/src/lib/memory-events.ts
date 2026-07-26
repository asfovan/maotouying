import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event"
import { isAssistantWindow } from "@/lib/shared-auth"

export const SHARED_MEMORY_CHANGED_EVENT = "shared:memory-changed"

export type MemoryChangedEvent =
  | { scope: "global"; userId: number; revision: string }
  | { scope: "case"; casePath: string; revision: string }

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

export async function notifyMemoryChanged(change: MemoryChangedEvent): Promise<void> {
  if (!isTauriRuntime()) return
  const target = isAssistantWindow() ? "main" : "assistant"
  await emitTo(target, SHARED_MEMORY_CHANGED_EVENT, change).catch(() => {
    // The other window is optional.
  })
}

export function listenForMemoryChanged(
  handler: (change: MemoryChangedEvent) => void | Promise<void>,
): Promise<UnlistenFn> {
  return listen<MemoryChangedEvent>(SHARED_MEMORY_CHANGED_EVENT, (event) => {
    void handler(event.payload)
  })
}
