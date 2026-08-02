import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import {
  PkulawMcpSettingsContent,
  type PkulawMcpSettingsContentProps,
} from "@/components/settings/pkulaw-mcp-settings"

const services = [
  {
    id: "law-semantic",
    displayName: "检索法律法规-语义",
    description: "提供基于语义理解的法律法规检索",
    endpoint: "https://apim-gateway.pkulaw.com/mcp-law-search-service/mcp",
    docUrl: "https://mcp.pkulaw.com/docs?doc=law-semantic",
  },
  {
    id: "citation-validator",
    displayName: "修正生成幻觉-法条",
    description: "分析问答中的法条引用",
    endpoint: "https://apim-gateway.pkulaw.com/pku_citation_validator/mcp",
    docUrl: "https://mcp.pkulaw.com/docs?doc=citation-validator",
  },
]

function props(
  overrides: Partial<PkulawMcpSettingsContentProps> = {},
): PkulawMcpSettingsContentProps {
  return {
    services,
    servicesError: null,
    accessToken: "",
    showAccessToken: false,
    loadingCredential: false,
    saving: false,
    saveState: { kind: "idle" },
    probing: false,
    probeError: null,
    report: null,
    hasUnsavedChanges: false,
    canUseToken: false,
    onAccessTokenChange: () => undefined,
    onToggleAccessToken: () => undefined,
    onSave: () => undefined,
    onProbe: () => undefined,
    ...overrides,
  }
}

describe("PkulawMcpSettingsContent", () => {
  it("renders the account-scoped credential controls and non-consuming probe scope", () => {
    const html = renderToStaticMarkup(<PkulawMcpSettingsContent {...props()} />)

    expect(html).toContain("北大法宝")
    expect(html).toContain("按猫头鹰账号隔离保存在系统凭据管理器")
    expect(html).toContain("Bearer + 空格 + Token")
    expect(html).toContain("initialize 与 tools/list")
    expect(html).toContain("按官方 CLI")
    expect(html).toContain("不调用真实工具")
    expect(html).toContain("检测全部服务")
    expect(html).toContain("检索法律法规-语义")
    expect(html).toContain("修正生成幻觉-法条")
    expect(html).toContain('type="password"')
    expect(html).toContain('aria-pressed="false"')
  })

  it("renders per-service tool-list and access results", () => {
    const html = renderToStaticMarkup(
      <PkulawMcpSettingsContent
        {...props({
          canUseToken: true,
          report: {
            requestId: "request-1",
            status: "partial",
            durationMs: 1250,
            services: [
              {
                serviceId: "law-semantic",
                status: "success",
                endpoint: services[0].endpoint,
                toolCount: 1,
                toolNames: ["search_law"],
                message: "MCP 初始化成功，发现 1 个工具",
              },
              {
                serviceId: "citation-validator",
                status: "forbidden",
                endpoint: services[1].endpoint,
                toolCount: 0,
                toolNames: [],
                message: "当前账号未开通或该服务已过期",
              },
            ],
          },
        })}
      />,
    )

    expect(html).toContain("部分通畅")
    expect(html).toContain("search_law")
    expect(html).toContain("未开通")
    expect(html).toContain("1.3 秒")
  })
})
