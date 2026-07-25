import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SettingsAboutView } from "@/components/settings/settings-about"

describe("SettingsAboutView", () => {
  it("centers the branded update experience and displays the app logo", () => {
    const html = renderToStaticMarkup(<SettingsAboutView />)

    expect(html).toContain("关于与更新")
    expect(html).toContain("猫头鹰 Logo")
    expect(html).toContain("icon.png")
    expect(html).toContain("max-w-[280px]")
    expect(html).toContain("mx-auto my-auto")
    expect(html).toContain("ZhenGuo.ai 法律 AI 工作台")
    expect(html).toContain("检查更新")
  })
})
