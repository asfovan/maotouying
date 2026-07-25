import { Children, type ReactElement, type ReactNode } from "react"
import { describe, expect, it } from "vitest"
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area"

describe("ScrollArea", () => {
  it("renders opt-in vertical edge fades using the Base UI overflow threshold", () => {
    const root = ScrollArea({
      children: "content",
      fadeEdges: true,
      viewportClassName: "viewport-class",
    }) as ReactElement<{
      children: ReactNode
      overflowEdgeThreshold?: number
    }>
    const children = Children.toArray(root.props.children)
    const viewport = children[0] as ReactElement<{ className?: string }>
    const fadeFragment = children[2] as ReactElement<{ children: ReactNode }>
    const fades = Children.toArray(fadeFragment.props.children) as ReactElement<{
      "data-slot"?: string
    }>[]

    expect(root.props.overflowEdgeThreshold).toBe(1)
    expect(viewport.props.className).toContain("viewport-class")
    expect(fades.map((fade) => fade.props["data-slot"])).toEqual([
      "scroll-area-fade-start",
      "scroll-area-fade-end",
    ])
  })

  it("uses the shared thin scrollbar tokens without arrow controls", () => {
    const scrollbar = ScrollBar({}) as ReactElement<{
      children: ReactNode
      className?: string
    }>
    const thumb = Children.only(scrollbar.props.children) as ReactElement<{
      className?: string
    }>

    expect(scrollbar.props.className).toContain("data-vertical:w-1.5")
    expect(scrollbar.props.className).toContain("data-horizontal:h-1.5")
    expect(thumb.props.className).toContain("bg-[var(--scrollbar-thumb)]")
  })
})
