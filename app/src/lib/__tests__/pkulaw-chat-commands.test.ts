import { describe, expect, it } from "vitest"
import {
  filterPkulawChatCommands,
  parsePkulawChatCommand,
} from "@/lib/pkulaw-chat-commands"

describe("pkulaw chat commands", () => {
  it("parses a command after the generated mention prefix and keeps multiline text", () => {
    const parsed = parsePkulawChatCommand([
      "`@裁定书.md`",
      "/anhao 帮我识别案号",
      "并返回法院和裁判日期",
    ].join("\n"))

    expect(parsed?.definition.command).toBe("/anhao")
    expect(parsed?.body).toBe("帮我识别案号\n并返回法院和裁判日期")
  })

  it("does not trigger a slash command buried in ordinary chat text", () => {
    expect(parsePkulawChatCommand("先解释下面内容\n/anhao （2024）浙01民终1号")).toBeNull()
  })

  it("filters by Chinese name, command, and description", () => {
    expect(filterPkulawChatCommands("案号").map((item) => item.command)).toEqual(["/anhao"])
    expect(filterPkulawChatCommands("fag").map((item) => item.command)).toEqual(["/fagui"])
    expect(filterPkulawChatCommands("相似司法案例").map((item) => item.command)).toEqual(["/anli"])
  })
})
