import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { DocumentDesensitizationPanel } from "@/components/document-desensitization/document-desensitization-panel"

describe("DocumentDesensitizationPanel home navigation", () => {
  it("renders four persistent tabs and defaults to the complete configuration", () => {
    const html = renderToStaticMarkup(<DocumentDesensitizationPanel />)

    expect(html).toMatch(/<button(?=[^>]*data-active)(?=[^>]*aria-selected="true")[^>]*>全部<\/button>/)
    expect(html.indexOf(">全部</button>")).toBeLessThan(html.indexOf(">内置</button>"))
    expect(html.indexOf(">内置</button>")).toBeLessThan(html.indexOf(">自定义</button>"))
    expect(html.indexOf(">自定义</button>")).toBeLessThan(html.indexOf(">脱敏历史</button>"))
    expect(html).not.toContain("本账号全局配置")
    expect(html).not.toContain("自动保存")
    expect(html).toContain("当前待处理源文件：")
    expect(html).toContain("未选择文件")
    expect(html).toContain("系统内置字段")
    expect(html).toContain("自定义字段")
    expect(html).toContain("开始脱敏")
    expect(html).toContain("flex shrink-0 flex-col gap-2")
    expect(html).toContain("flex min-w-0 flex-wrap items-center gap-2")
    expect(html).toContain("h-8 w-full max-w-full")
    expect(html).toContain("sm:w-fit")
    expect(html).toContain("flex min-w-0 flex-1 basis-[240px] items-center")
    expect(html).toContain("min-w-0 truncate text-[var(--skill-foreground)]")
    expect(html).toContain('data-slot="scroll-area"')
    expect(html).toContain("skills-reference-surface h-full min-h-0")
    expect(html).toContain('data-slot="scroll-area-fade-start"')
    expect(html).toContain('data-slot="scroll-area-fade-end"')
  })
})
