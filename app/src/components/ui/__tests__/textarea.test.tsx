import type { ReactElement } from "react"
import { describe, expect, it } from "vitest"
import { Textarea } from "@/components/ui/textarea"

describe("Textarea focus style", () => {
  it("uses a clipped-safe one-pixel inset ring in the textarea border color", () => {
    const element = Textarea({}) as ReactElement<{ className: string }>

    expect(element.props.className).toContain("focus-visible:border-input")
    expect(element.props.className).toContain("focus-visible:ring-1")
    expect(element.props.className).toContain("focus-visible:ring-inset")
    expect(element.props.className).toContain("focus-visible:ring-input")
    expect(element.props.className).not.toContain("focus-visible:ring-3")
  })
})
