import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PkulawMcpToolName } from "@/commands/pkulaw-mcp"
import type { DisplayMessage } from "@/stores/chat-store"

const mocks = vi.hoisted(() => ({
  collectStructured: vi.fn(),
  collectText: vi.fn(),
  invokeTool: vi.fn(),
}))

vi.mock("@/lib/pkulaw-llm", () => ({
  collectPkulawStructuredResponse: mocks.collectStructured,
  collectPkulawTextResponse: mocks.collectText,
  stripPkulawCodeFence: (content: string) => content.trim(),
}))

vi.mock("@/lib/pkulaw-mcp-client", () => ({
  invokePkulawTool: mocks.invokeTool,
}))

import {
  buildPkulawRecentContext,
  executePkulawChatCommand,
  type ParsedPkulawChatCommand,
} from "@/lib/pkulaw-chat-commands"
import {
  filterChatSlashCommands,
  parseChatSlashCommand,
} from "@/lib/chat-slash-commands"

function parsePkulawChatCommand(text: string): ParsedPkulawChatCommand | null {
  const parsed = parseChatSlashCommand(text)
  if (!parsed || parsed.definition.kind !== "pkulaw") return null
  return { definition: parsed.definition, body: parsed.body }
}

function filterPkulawChatCommands(query: string) {
  return filterChatSlashCommands(query).filter((item) => item.kind === "pkulaw")
}

function mcpResult(toolName: PkulawMcpToolName, data: unknown) {
  return {
    requestId: `request-${toolName}`,
    serviceId: `service-${toolName}`,
    toolName,
    durationMs: 10,
    data,
    text: null,
    isError: false,
  }
}

const config = {} as Parameters<typeof executePkulawChatCommand>[0]["config"]

describe("pkulaw chat commands", () => {
  beforeEach(() => {
    mocks.collectStructured.mockReset()
    mocks.collectText.mockReset()
    mocks.invokeTool.mockReset()
  })

  it("parses /fabao after the generated mention prefix and keeps multiline text", () => {
    const parsed = parsePkulawChatCommand([
      "`@裁定书.md`",
      "/fabao 帮我识别案号",
      "并返回法院和裁判日期",
    ].join("\n"))

    expect(parsed?.definition.command).toBe("/fabao")
    expect(parsed?.body).toBe("帮我识别案号\n并返回法院和裁判日期")
  })

  it("removes the four legacy commands from parsing and suggestions", () => {
    expect(parsePkulawChatCommand("/anhao （2024）浙01民终1号")).toBeNull()
    expect(parsePkulawChatCommand("/fatiao 民法典第二条")).toBeNull()
    expect(parsePkulawChatCommand("/anli 查询相似案例")).toBeNull()
    expect(parsePkulawChatCommand("/fagui 查询相关法规")).toBeNull()
    expect(filterPkulawChatCommands("法宝").map((item) => item.command)).toEqual(["/fabao"])
    expect(filterPkulawChatCommands("案号")).toEqual([])
  })

  it("does not trigger a slash command buried in ordinary chat text", () => {
    expect(parsePkulawChatCommand("先解释下面内容\n/fabao （2024）浙01民终1号")).toBeNull()
  })

  it("keeps only recent user and assistant context and serializes prior pkulaw cards", () => {
    const messages: DisplayMessage[] = Array.from({ length: 9 }, (_, index) => ({
      id: String(index + 1),
      role: index === 0 ? "system" : index % 2 === 0 ? "assistant" : "user",
      content: `消息 ${index + 1}`,
      timestamp: index,
      conversationId: "conversation-1",
      ...(index === 8 ? {
        parts: [{
          type: "pkulaw_result" as const,
          command: "/fabao" as const,
          toolName: "search_case" as const,
          title: "司法案例 · 语义检索",
          querySummary: "金融借款合同纠纷",
          result: {
            items: [{
              id: "case-1",
              title: "示例裁定书",
              subtitle: "（2024）川01民终1号",
              sourceUrl: "https://www.pkulaw.com/pfnl/example.html",
            }],
          },
        }],
      } : {}),
    }))

    const context = buildPkulawRecentContext(messages)

    expect(context).not.toContain("消息 1")
    expect(context).toContain("消息 2")
    expect(context).toContain("司法案例 · 语义检索")
    expect(context).toContain("示例裁定书")
  })

  it("splits a mixed request into exact law, related law, and related case cards without synthesis", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "sources_only",
        tasks: [
          { tool: "get_law_item_content", goal: "查询《民法典》第五百七十七条完整原文" },
          { tool: "search_article", goal: "查询人身损害赔偿相关法律法规" },
          { tool: "search_case", goal: "查询人身损害赔偿相关案例" },
        ],
      })
      .mockResolvedValueOnce({
        items: [{ title: "民法典", article_number: "第五百七十七条" }],
      })
      .mockResolvedValueOnce({ text: "人身损害赔偿相关法律法规", size: 5 })
      .mockResolvedValueOnce({ text: "人身损害赔偿相关司法案例", size: 5 })
    mocks.invokeTool.mockImplementation(async (toolName: PkulawMcpToolName) => (
      mcpResult(toolName, [{ Title: `${toolName} 返回结果`, Url: "https://www.pkulaw.com/example.html" }])
    ))

    const parsed = parsePkulawChatCommand(
      "/fabao 帮我查《民法典》第五百七十七条的完整原文，顺便再查一下人身损害赔偿的相关法律法规以及案例",
    )!
    const result = await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(mocks.invokeTool).toHaveBeenCalledTimes(3)
    expect(mocks.invokeTool).toHaveBeenCalledWith(
      "get_law_item_content",
      { title: "民法典", tiao_num: 577 },
      expect.anything(),
    )
    expect(result.parts.filter((part) => part.type === "pkulaw_result")).toHaveLength(3)
    expect(result.parts.map((part) => part.type)).toEqual([
      "pkulaw_result",
      "pkulaw_result",
      "pkulaw_result",
    ])
    expect(mocks.collectText).not.toHaveBeenCalled()
  })

  it("adds a grounded synthesis only when the router identifies an analysis request", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "synthesize",
        synthesis_instruction: "比较当前材料与相似案例的不同之处",
        tasks: [{ tool: "search_case", goal: "检索与材料事实相似的案例" }],
      })
      .mockResolvedValueOnce({ text: "买卖合同解除及损失赔偿争议", case_type: "民事", size: 5 })
    mocks.invokeTool.mockResolvedValue(mcpResult("search_case", Array.from(
      { length: 6 },
      (_, index) => ({
        Title: `某买卖合同纠纷判决书 ${index + 1}`,
        Court: "某中级人民法院",
        Url: `https://www.pkulaw.com/pfnl/example-${index + 1}.html`,
        Fulltext: `法院认为合同解除后应结合过错确定损失。结果 ${index + 1}`,
      }),
    )))
    mocks.collectText.mockResolvedValue("当前材料与案例在违约行为认定方面相似，但损失范围不同。")

    const parsed = parsePkulawChatCommand("/fabao 查一下当前文档的相似案例，并总结不同之处")!
    const result = await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [{
        id: "1",
        role: "user",
        content: "买方迟延付款后，卖方解除合同并主张全部预期利益损失。",
        timestamp: 1,
        conversationId: "conversation-1",
      }],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(result.parts).toHaveLength(2)
    expect(result.parts[0]?.type).toBe("pkulaw_result")
    expect(result.parts[1]).toEqual({
      type: "text",
      text: "### 综合分析\n\n当前材料与案例在违约行为认定方面相似，但损失范围不同。",
    })
    expect(mocks.invokeTool).toHaveBeenCalledWith(
      "search_case",
      { text: "买卖合同解除及损失赔偿争议", size: 20 },
      expect.anything(),
    )
    expect(mocks.collectText).toHaveBeenCalledTimes(1)
    const synthesisMessages = JSON.stringify(mocks.collectText.mock.calls[0]?.[1])
    expect(synthesisMessages).toContain("某买卖合同纠纷判决书 5")
    expect(synthesisMessages).not.toContain("某买卖合同纠纷判决书 6")
  })

  it("bounds long case fields and source context before synthesis", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "synthesize",
        synthesis_instruction: "比较不同法院的裁判倾向",
        tasks: [{ tool: "search_case", goal: "检索酒后驾车导致重大交通事故的判决案例" }],
      })
      .mockResolvedValueOnce({ text: "酒后驾车导致重大交通事故的裁判案例" })
    mocks.invokeTool.mockResolvedValue(mcpResult("search_case", Array.from(
      { length: 5 },
      (_, index) => ({
        Title: `交通肇事案件判决书 ${index + 1}`,
        Court: `第 ${index + 1} 人民法院`,
        Identified: `认定${"甲".repeat(4_000)}`,
        Ascertain: `查明${"乙".repeat(4_000)}`,
        referee_result: `裁判结果${"丙".repeat(4_000)}`,
        Fulltext: `案件正文${"丁".repeat(4_000)}`,
        Url: `https://www.pkulaw.com/pfnl/traffic-${index + 1}.html`,
      }),
    )))
    mocks.collectText.mockResolvedValue("各法院均重视事故后果，但在量刑情节评价上存在差异。")

    const parsed = parsePkulawChatCommand(
      "/fabao 酒后驾车导致重大交通事故，找几个法院的判决案例，看裁判倾向有什么差异。",
    )!
    await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [{
        id: "1",
        role: "assistant",
        content: `上下文开头${"上".repeat(10_000)}上下文末尾`,
        timestamp: 1,
        conversationId: "conversation-1",
      }],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    const messages = mocks.collectText.mock.calls[0]?.[1] as Array<{ content: string }>
    const synthesisInput = messages[1]?.content ?? ""
    expect(synthesisInput.length).toBeLessThan(26_000)
    expect(synthesisInput).toContain("交通肇事案件判决书 1")
    expect(synthesisInput).toContain("交通肇事案件判决书 5")
    expect(synthesisInput).not.toContain("上下文末尾")
    expect(synthesisInput).not.toContain("甲".repeat(601))
    expect(synthesisInput).not.toContain("乙".repeat(601))
    expect(synthesisInput).not.toContain("丁".repeat(701))
  })

  it("keeps MCP cards when synthesis is interrupted", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "synthesize",
        synthesis_instruction: "比较裁判倾向",
        tasks: [{ tool: "search_case", goal: "检索交通肇事案例" }],
      })
      .mockResolvedValueOnce({ text: "酒后驾车重大交通事故案例" })
    mocks.invokeTool.mockResolvedValue(mcpResult("search_case", [{
      Title: "某交通肇事罪判决书",
      Court: "某人民法院",
      Url: "https://www.pkulaw.com/pfnl/traffic.html",
    }]))
    mocks.collectText.mockRejectedValue(new Error("Network error"))

    const parsed = parsePkulawChatCommand(
      "/fabao 酒后驾车导致重大交通事故，找几个法院的判决案例，看裁判倾向有什么差异。",
    )!
    const result = await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(result.parts[0]?.type).toBe("pkulaw_result")
    expect(result.parts[1]).toEqual({
      type: "text",
      text: "### 综合分析未完成\n\n北大法宝检索结果已保留，但本次模型连接中断。可基于上方结果重新发起总结或比较。",
    })
    expect(result.summary).toContain("展示 1 条结果")
    expect(mocks.collectText).toHaveBeenCalledTimes(1)
  })

  it("still propagates an explicit cancellation during synthesis", async () => {
    const controller = new AbortController()
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "synthesize",
        tasks: [{ tool: "search_case", goal: "检索交通肇事案例" }],
      })
      .mockResolvedValueOnce({ text: "酒后驾车重大交通事故案例" })
    mocks.invokeTool.mockResolvedValue(mcpResult("search_case", [{
      Title: "某交通肇事罪判决书",
    }]))
    mocks.collectText.mockImplementation(async () => {
      controller.abort()
      throw new Error("操作已取消")
    })

    const parsed = parsePkulawChatCommand("/fabao 比较酒后驾车重大交通事故案例的裁判倾向")!
    await expect(executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: controller.signal,
    })).rejects.toThrow("操作已取消")
  })

  it("drops inferred semantic-case filters that the user did not explicitly request", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "sources_only",
        tasks: [{ tool: "search_case", goal: "查询房屋租赁押金拒退的相似案例" }],
      })
      .mockResolvedValueOnce({
        text: "房屋租赁合同到期后，出租人拒绝返还押金的相似案件",
        case_type: "民事",
        doc_type: "民事判决书",
        courthouse_province: "北京市",
        decision_date_start: "2020-01-01",
        size: 20,
      })
    mocks.invokeTool.mockResolvedValue(mcpResult("search_case", [{
      Title: "某房屋租赁合同纠纷判决书",
      Url: "https://www.pkulaw.com/pfnl/example.html",
    }]))

    const parsed = parsePkulawChatCommand(
      "/fabao 房屋租赁合同到期后，房东拒绝退还押金，给我几个类似案例",
    )!
    await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(mocks.invokeTool).toHaveBeenCalledWith(
      "search_case",
      {
        text: "房屋租赁合同到期后，出租人拒绝返还押金的相似案件",
        size: 20,
      },
      expect.anything(),
    )
  })

  it("keeps semantic-case filters that the user explicitly requested", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "sources_only",
        tasks: [{ tool: "search_case", goal: "在民事案件判决书中查询押金拒退案例" }],
      })
      .mockResolvedValueOnce({
        text: "房屋租赁合同到期后拒绝返还押金",
        case_type: "民事",
        doc_type: "判决书",
        courthouse_name: "北京市朝阳区人民法院",
        size: 5,
      })
    mocks.invokeTool.mockResolvedValue(mcpResult("search_case", []))

    const parsed = parsePkulawChatCommand(
      "/fabao 只查询民事案件中的判决书：房屋租赁合同到期后拒绝退还押金",
    )!
    await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(mocks.invokeTool).toHaveBeenCalledWith(
      "search_case",
      {
        text: "房屋租赁合同到期后拒绝返还押金",
        case_type: "民事案件",
        doc_type: "判决书",
        size: 20,
      },
      expect.anything(),
    )
  })

  it("keeps semantic result size fixed at twenty even when the user requests another count", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "sources_only",
        tasks: [{ tool: "search_case", goal: "查询十个押金拒退案例" }],
      })
      .mockResolvedValueOnce({
        text: "房屋租赁合同到期后拒绝返还押金",
        size: 5,
      })
    mocks.invokeTool.mockResolvedValue(mcpResult("search_case", []))

    const parsed = parsePkulawChatCommand(
      "/fabao 给我十个房屋租赁合同到期后拒绝退还押金的类似案例",
    )!
    await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(mocks.invokeTool).toHaveBeenCalledWith(
      "search_case",
      {
        text: "房屋租赁合同到期后拒绝返还押金",
        size: 20,
      },
      expect.anything(),
    )
  })

  it("can plan and invoke all seven routable MCP tools", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "sources_only",
        tasks: [
          { tool: "get_law_list", goal: "按标题关键词查询数据安全法规" },
          { tool: "search_article", goal: "语义查询个人信息保护相关法规" },
          { tool: "get_case_list", goal: "按正文关键词查询案例" },
          { tool: "search_case", goal: "语义查询相似案例" },
          { tool: "anhao_recognition", goal: "识别案号" },
          { tool: "law_recognition", goal: "识别法条" },
          { tool: "get_law_item_content", goal: "查询民法典第二条原文" },
        ],
      })
      .mockResolvedValueOnce({ Title: "数据安全" })
      .mockResolvedValueOnce({ text: "个人信息保护相关法律责任", size: 5 })
      .mockResolvedValueOnce({ Fulltext: "个人信息泄露" })
      .mockResolvedValueOnce({ text: "个人信息泄露损害赔偿案例", size: 5 })
      .mockResolvedValueOnce({ source_spans: ["（2024）川01民终1号"] })
      .mockResolvedValueOnce({ source_spans: ["《民法典》第二条"] })
      .mockResolvedValueOnce({ items: [{ title: "民法典", article_number: "第二条" }] })
    mocks.invokeTool.mockImplementation(async (toolName: PkulawMcpToolName) => (
      mcpResult(toolName, [{ Title: `${toolName} 结果` }])
    ))

    const parsed = parsePkulawChatCommand(
      "/fabao 查询数据安全和个人信息保护法规及案例，识别（2024）川01民终1号与《民法典》第二条，并取得该条原文",
    )!
    const result = await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(mocks.invokeTool.mock.calls.map(([toolName]) => toolName)).toEqual([
      "get_law_list",
      "search_article",
      "get_case_list",
      "search_case",
      "anhao_recognition",
      "law_recognition",
      "get_law_item_content",
    ])
    expect(mocks.invokeTool).toHaveBeenCalledWith(
      "search_article",
      expect.objectContaining({ size: 20 }),
      expect.anything(),
    )
    expect(mocks.invokeTool).toHaveBeenCalledWith(
      "search_case",
      expect.objectContaining({ size: 20 }),
      expect.anything(),
    )
    expect(result.parts.filter((part) => part.type === "pkulaw_result")).toHaveLength(7)
  })

  it("keeps successful cards when another MCP call fails", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "sources_only",
        tasks: [
          { tool: "search_article", goal: "查询相关法规" },
          { tool: "search_case", goal: "查询相关案例" },
        ],
      })
      .mockResolvedValueOnce({ text: "人身损害赔偿法规", size: 5 })
      .mockResolvedValueOnce({ text: "人身损害赔偿案例", size: 5 })
    mocks.invokeTool.mockImplementation(async (toolName: PkulawMcpToolName) => {
      if (toolName === "search_case") throw new Error("上游暂不可用")
      return mcpResult(toolName, [{ Title: "人身损害赔偿法规" }])
    })

    const parsed = parsePkulawChatCommand("/fabao 查询人身损害赔偿相关法规和案例")!
    const result = await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })
    const cards = result.parts.filter(
      (part): part is Extract<(typeof result.parts)[number], { type: "pkulaw_result" }> => (
        part.type === "pkulaw_result"
      ),
    )

    expect(cards).toHaveLength(2)
    expect(cards[0]?.result.items).toHaveLength(1)
    expect(cards[1]?.result.summary).toContain("调用失败：上游暂不可用")
    expect(result.summary).toContain("另有 1 项未完成")
  })

  it("redirects link generation to the dedicated document action", async () => {
    mocks.collectStructured.mockResolvedValueOnce({
      response_mode: "sources_only",
      tasks: [],
    })

    const parsed = parsePkulawChatCommand("/fabao 给这段法规生成法条链接")!
    const result = await executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })

    expect(mocks.invokeTool).not.toHaveBeenCalled()
    expect(result.parts[0]).toMatchObject({ type: "text" })
    expect(result.summary).toContain("Markdown 预览页")
  })

  it("asks for material only when neither recent context nor an explicit file is available", async () => {
    const parsed = parsePkulawChatCommand("/fabao 查一下当前文档的相似案例")!
    await expect(executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })).rejects.toThrow("当前对话没有可用于处理该请求的上下文")
    expect(mocks.collectStructured).not.toHaveBeenCalled()
    expect(mocks.invokeTool).not.toHaveBeenCalled()
  })

  it("blocks more than eight MCP calls before consuming MCP quota", async () => {
    mocks.collectStructured
      .mockResolvedValueOnce({
        response_mode: "sources_only",
        tasks: [{ tool: "get_law_item_content", goal: "查询九个明确法条" }],
      })
      .mockResolvedValueOnce({
        items: Array.from({ length: 9 }, (_, index) => ({
          title: "民法典",
          article_number: String(index + 1),
        })),
      })

    const parsed = parsePkulawChatCommand("/fabao 查询民法典第一条至第九条")!
    await expect(executePkulawChatCommand({
      parsed,
      mentions: [],
      recentMessages: [],
      casePath: "/case",
      config,
      signal: new AbortController().signal,
    })).rejects.toThrow("超过单次 8 次上限")
    expect(mocks.invokeTool).not.toHaveBeenCalled()
  })
})
