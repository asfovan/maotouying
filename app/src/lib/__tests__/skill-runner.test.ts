import { describe, expect, it, vi } from "vitest"
import { Sparkles } from "lucide-react"
import { getSkill } from "@/lib/skills-registry"
import { runSkill } from "@/lib/skill-runner"

describe("skill-runner", () => {
  it("sends a hidden skill display label while preserving the real prompt", async () => {
    const skill = getSkill("summarize_file")
    expect(skill).toBeDefined()

    const sendMessage = vi.fn<Parameters<typeof runSkill>[0]["sendMessage"]>().mockResolvedValue(undefined)
    const createConversation = vi.fn().mockReturnValue("conv_1")
    const renameConversation = vi.fn()
    const setActiveView = vi.fn()
    const setRightPanelCollapsed = vi.fn()
    const setSelectedFile = vi.fn()

    await runSkill({
      skill: skill!,
      context: {
        currentCase: {
          name: "示例案件",
          path: "/cases/demo",
          createdAt: "2026-04-18",
        },
        selectedPath: "/cases/demo/materials/contracts/contract.pdf",
        selectedKind: "file",
      },
      sendMessage,
      chatActions: {
        createConversation,
        renameConversation,
      },
      appActions: {
        setActiveView,
        setRightPanelCollapsed,
        setSelectedFile,
      },
    })

    expect(sendMessage).toHaveBeenCalledTimes(1)
    const [userMessage, options] = sendMessage.mock.calls[0]

    expect(userMessage).toContain("请调用 read_file 读取该文件内容")
    expect(options.displayContent).toBe("已应用技能：总结当前文件")
    expect(options.skillMeta.skillId).toBe("summarize_file")
    expect(options.mentionedFiles).toEqual([
      {
        title: "contract.pdf",
        path: "/cases/demo/materials/contracts/contract.pdf",
        kind: "file",
      },
    ])
    expect(setRightPanelCollapsed).toHaveBeenCalledWith(false)
    expect(setSelectedFile).toHaveBeenCalledWith("/cases/demo/materials/contracts/contract.pdf")
    expect(renameConversation).toHaveBeenCalledWith("conv_1", "总结文件：contract.pdf")
  })

  it("supports {name} placeholders in generated conversation titles", async () => {
    const sendMessage = vi.fn<Parameters<typeof runSkill>[0]["sendMessage"]>().mockResolvedValue(undefined)
    const renameConversation = vi.fn()

    await runSkill({
      skill: {
        id: "user-abc",
        name: "生成庭审提纲",
        description: "测试技能",
        icon: "Sparkles",
        iconComponent: Sparkles,
        contextType: "none",
        group: "自定义技能",
        defaultSaveTarget: "notes",
        defaultFilename: "{date}-result",
        conversationTitle: "{name}",
        source: "user",
        userPromptTemplate: "请输出结果。",
        systemAddon: "测试",
      },
      context: {
        currentCase: {
          name: "示例案件",
          path: "/cases/demo",
          createdAt: "2026-04-18",
        },
      },
      sendMessage,
      chatActions: {
        createConversation: vi.fn().mockReturnValue("conv_2"),
        renameConversation,
      },
      appActions: {
        setActiveView: vi.fn(),
        setRightPanelCollapsed: vi.fn(),
        setSelectedFile: vi.fn(),
      },
    })

    expect(renameConversation).toHaveBeenCalledWith("conv_2", "生成庭审提纲")
  })
})
