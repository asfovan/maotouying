import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { DocumentDesensitizationConfigView } from "@/components/document-desensitization/document-desensitization-config"
import type { DocumentDesensitizationConfig } from "@/lib/document-desensitization-prompts"

const CONFIG: DocumentDesensitizationConfig = {
  selectedFieldIds: ["personal_name"],
  fieldOverrides: {},
  customFields: [{
    id: "case-code",
    title: "案件代号",
    description: "将案件内部代号统一替换为占位符。",
    enabled: true,
  }],
}

function renderConfig(scope: "all" | "builtin" | "custom") {
  return renderToStaticMarkup(
    <DocumentDesensitizationConfigView
      value={CONFIG}
      onChange={() => undefined}
      scope={scope}
    />,
  )
}

describe("DocumentDesensitizationConfigView", () => {
  it("shows both field sections in the all scope with concise headings", () => {
    const html = renderConfig("all")

    expect(html).toContain("系统内置字段")
    expect(html).toContain("自定义字段")
    expect(html).toContain("案件代号")
    expect(html).not.toContain("STEP 1")
    expect(html).not.toContain("STEP 2")
  })

  it("shows only built-in fields in the builtin scope", () => {
    const html = renderConfig("builtin")

    expect(html).toContain("系统内置字段")
    expect(html).toContain("全选")
    expect(html).toContain("清空")
    expect(html).not.toContain("自定义字段")
    expect(html).not.toContain("案件代号")
  })

  it("shows only custom fields in the custom scope", () => {
    const html = renderConfig("custom")

    expect(html).toContain("自定义字段")
    expect(html).toContain("案件代号")
    expect(html).toContain("1 个已启用")
    expect(html).not.toContain("系统内置字段")
    expect(html).not.toContain("本账号全局配置")
    expect(html).not.toContain("当前待处理源文件")
  })
})
