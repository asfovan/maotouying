import { describe, expect, it, vi } from "vitest"
import {
  APP_CONTEXT_MENU_ALLOWED_SELECTOR,
  blockDisallowedAppContextMenu,
  isAppContextMenuAllowed,
} from "@/lib/app-context-menu"

function createTarget(closestResult: unknown): EventTarget {
  return {
    closest: vi.fn((selector: string) => (
      selector === APP_CONTEXT_MENU_ALLOWED_SELECTOR ? closestResult : null
    )),
  } as unknown as EventTarget
}

describe("app context menu policy", () => {
  it("allows context menus inside the explicitly marked file-tree scope", () => {
    const target = createTarget({})
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()

    blockDisallowedAppContextMenu({ target, preventDefault, stopPropagation })

    expect(isAppContextMenuAllowed(target)).toBe(true)
    expect(preventDefault).not.toHaveBeenCalled()
    expect(stopPropagation).not.toHaveBeenCalled()
  })

  it("blocks native and component context menus everywhere else", () => {
    const target = createTarget(null)
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()

    blockDisallowedAppContextMenu({ target, preventDefault, stopPropagation })

    expect(isAppContextMenuAllowed(target)).toBe(false)
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(stopPropagation).toHaveBeenCalledOnce()
  })

  it("uses the parent element when the event target cannot call closest", () => {
    const target = {
      parentElement: createTarget({}),
    } as unknown as EventTarget

    expect(isAppContextMenuAllowed(target)).toBe(true)
  })
})
