import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  settings: {
    data: { contact_info: "服务热线：**400-123-4567**" } as { contact_info?: string } | null,
    isLoading: false,
    error: null as string | null,
  },
}))

vi.mock("@/hooks/use-public-settings", () => ({
  usePublicSettings: () => mocks.settings,
}))

import { CustomerServiceContactIndicator } from "@/components/layout/customer-service-contact-indicator"

describe("CustomerServiceContactIndicator", () => {
  beforeEach(() => {
    mocks.settings.data = { contact_info: "服务热线：**400-123-4567**" }
    mocks.settings.isLoading = false
    mocks.settings.error = null
  })

  it("renders contact details as a background-task-style collapsible block", () => {
    const html = renderToStaticMarkup(<CustomerServiceContactIndicator collapsed={false} />)

    expect(html).toContain("交流群")
    expect(html).toContain("lucide-messages-square")
    expect(html).toContain("400-123-4567")
    expect(html).toContain("rounded-md border border-[#E4DDD1] bg-[#F2EEE6]")
    expect(html).toContain("max-h-40 overflow-y-auto")
  })

  it("keeps a compact customer-service entry when the main sidebar is collapsed", () => {
    const html = renderToStaticMarkup(<CustomerServiceContactIndicator collapsed />)

    expect(html).toContain('aria-label="交流群"')
    expect(html).toContain("lucide-messages-square")
    expect(html).toContain("size-5")
    expect(html).not.toContain("400-123-4567")
  })

  it("shows loading feedback inside the navigation block", () => {
    mocks.settings.data = null
    mocks.settings.isLoading = true

    const html = renderToStaticMarkup(<CustomerServiceContactIndicator collapsed={false} />)

    expect(html).toContain("正在加载")
    expect(html).toContain("animate-spin")
  })
})
