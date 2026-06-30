import { describe, expect, it } from "vitest"
import {
  parseContentToolCallsFromText,
  StreamingContentToolCallExtractor,
  stripContentToolCallBlocks,
} from "@/lib/content-tool-call-parser"
import type { ToolDefinition } from "@/lib/llm-providers"

const tools: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "read a file",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          offset: { type: "integer" },
          limit: { type: "integer" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_in_directory",
      description: "search files",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          query: { type: "string" },
          case_sensitive: { type: "boolean" },
          max_results: { type: "integer" },
        },
        required: ["path", "query"],
      },
    },
  },
]

describe("content tool call parser", () => {
  it("parses DeepSeek DSML tool calls", () => {
    const content = [
      "我先读取文件。",
      "<｜DSML｜tool_calls>",
      "<｜DSML｜invoke name=\"read_file\">",
      "<｜DSML｜parameter name=\"path\" string=\"true\">materials/合同.md</｜DSML｜parameter>",
      "<｜DSML｜parameter name=\"offset\">8192</｜DSML｜parameter>",
      "<｜DSML｜parameter name=\"limit\">4096</｜DSML｜parameter>",
      "</｜DSML｜invoke>",
      "</｜DSML｜tool_calls>",
    ].join("")

    expect(parseContentToolCallsFromText(content, tools)).toEqual([
      {
        name: "read_file",
        arguments: {
          path: "materials/合同.md",
          offset: 8192,
          limit: 4096,
        },
      },
    ])
    expect(stripContentToolCallBlocks(content)).toBe("我先读取文件。")
  })

  it("parses MiniMax XML tool calls", () => {
    const content = [
      "<minimax:tool_call>",
      "<invoke name=\"search_in_directory\">",
      "<parameter name=\"path\">materials</parameter>",
      "<parameter name=\"query\">违约金</parameter>",
      "<parameter name=\"case_sensitive\">false</parameter>",
      "<parameter name=\"max_results\">10</parameter>",
      "</invoke>",
      "</minimax:tool_call>",
    ].join("")

    expect(parseContentToolCallsFromText(content, tools)).toEqual([
      {
        name: "search_in_directory",
        arguments: {
          path: "materials",
          query: "违约金",
          case_sensitive: false,
          max_results: 10,
        },
      },
    ])
  })

  it("buffers split streaming tool tags without emitting markup", () => {
    const extractor = new StreamingContentToolCallExtractor(tools)
    const first = extractor.process("准备读取<｜DSML｜tool_calls><｜DSML｜invoke name=\"read_file\">")
    const second = extractor.process(
      "<｜DSML｜parameter name=\"path\">materials/a.md</｜DSML｜parameter></｜DSML｜invoke>",
    )
    const third = extractor.process("</｜DSML｜tool_calls>后续")
    const final = extractor.finish()

    expect(first).toEqual({ contentDelta: "准备读取", toolCalls: [] })
    expect(second).toEqual({ contentDelta: "", toolCalls: [] })
    expect(third).toEqual({
      contentDelta: "",
      toolCalls: [
        {
          name: "read_file",
          arguments: { path: "materials/a.md" },
        },
      ],
    })
    expect(final).toEqual({ contentDelta: "后续", toolCalls: [] })
  })
})
