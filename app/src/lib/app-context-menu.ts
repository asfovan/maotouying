export const APP_CONTEXT_MENU_ALLOWED_SELECTOR = '[data-app-context-menu="allowed"]'

interface ClosestCapableTarget {
  closest: (selector: string) => unknown
}

interface ContextMenuGuardEvent {
  readonly target: EventTarget | null
  preventDefault: () => void
  stopPropagation: () => void
}

function getClosestCapableTarget(target: EventTarget | null): ClosestCapableTarget | null {
  if (!target || typeof target !== "object") {
    return null
  }

  const candidate = target as EventTarget & {
    closest?: unknown
    parentElement?: unknown
  }
  if (typeof candidate.closest === "function") {
    return candidate as EventTarget & ClosestCapableTarget
  }

  const parentElement = candidate.parentElement as { closest?: unknown } | null | undefined
  return parentElement && typeof parentElement.closest === "function"
    ? parentElement as ClosestCapableTarget
    : null
}

export function isAppContextMenuAllowed(target: EventTarget | null): boolean {
  return getClosestCapableTarget(target)?.closest(APP_CONTEXT_MENU_ALLOWED_SELECTOR) != null
}

export function blockDisallowedAppContextMenu(event: ContextMenuGuardEvent): void {
  if (isAppContextMenuAllowed(event.target)) {
    return
  }

  event.preventDefault()
  event.stopPropagation()
}
