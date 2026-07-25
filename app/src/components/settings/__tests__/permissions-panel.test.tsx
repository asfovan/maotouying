import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PermissionsContent } from "@/components/settings/permissions-panel"

describe("PermissionsPanel", () => {
  it("renders the empty state and high-risk permission policy", () => {
    const html = renderToStaticMarkup(
      <PermissionsContent
        alwaysAllowed={[]}
        alwaysAllowedGrantedAt={{}}
        onRevoke={() => undefined}
      />,
    )

    expect(html).toContain("已记住的权限")
    expect(html).toContain("暂无已记住的权限")
    expect(html).toContain("始终逐次确认")
    expect(html).toContain("覆盖原始材料")
    expect(html).toContain("覆盖证据材料")
  })

  it("renders remembered permissions with grant time and revoke action", () => {
    const html = renderToStaticMarkup(
      <PermissionsContent
        alwaysAllowed={["write_new_draft"]}
        alwaysAllowedGrantedAt={{
          write_new_draft: new Date("2026-07-25T08:00:00+08:00").getTime(),
        }}
        onRevoke={() => undefined}
      />,
    )

    expect(html).toContain("创建新草稿")
    expect(html).toContain("授权时间")
    expect(html).toContain("撤销授权")
    expect(html).not.toContain("(write_new_draft)")
  })
})
