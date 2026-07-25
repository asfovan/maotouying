import { Children, type ReactElement, type ReactNode } from "react"
import { describe, expect, it } from "vitest"
import { DialogContent } from "@/components/ui/dialog"

describe("Dialog nested overlay", () => {
  it("forces the backdrop to render for dialogs nested inside another dialog", () => {
    const portal = DialogContent({ children: null }) as ReactElement<{
      children: ReactNode
    }>
    const overlay = Children.toArray(portal.props.children)[0] as ReactElement<{
      forceRender?: boolean
    }>

    expect(overlay.props.forceRender).toBe(true)
  })
})
