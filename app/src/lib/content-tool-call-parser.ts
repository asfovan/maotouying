import type { ToolCallRequest, ToolDefinition } from "@/lib/llm-providers"

export interface ParsedContentToolCall {
  name: string
  arguments: Record<string, unknown>
}

export interface ContentToolCallChunk {
  contentDelta: string
  toolCalls: ParsedContentToolCall[]
}

const TOOL_MARKER_TAIL_LENGTH = 48
const DSML_PREFIX_PATTERN = String.raw`(?:[|｜]\s*)?(?:DSML|SDML)(?:\s*[|｜])?\s*`
const INTEGER_PARAMETER_NAMES = new Set([
  "limit",
  "offset",
  "max_results",
  "max_entries",
  "max_depth",
])
const BOOLEAN_PARAMETER_NAMES = new Set(["case_sensitive", "recursive"])

interface ToolBlockMatch {
  start: number
  end: number
  text: string
}

function normalizeToolMarkup(input: string): string {
  return input
    .replace(/<\s*minimax:tool_call\b[^>]*>/gi, "<tool_calls>")
    .replace(/<\s*\/\s*minimax:tool_call\s*>/gi, "</tool_calls>")
    .replace(
      new RegExp(
        String.raw`<\s*(\/?)\s*${DSML_PREFIX_PATTERN}(tool_calls|function_calls|invoke|parameter)\b([^>]*)>`,
        "gi",
      ),
      (_match, slash: string, tag: string, attrs: string) => {
        const normalizedTag = tag.toLowerCase() === "function_calls" ? "tool_calls" : tag
        return `<${slash}${normalizedTag}${attrs ?? ""}>`
      },
    )
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

function readAttribute(attrs: string, name: string): string | undefined {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = attrs.match(new RegExp(String.raw`\b${escapedName}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, "i"))
  const value = match?.[1] ?? match?.[2] ?? match?.[3]
  return typeof value === "string" ? decodeXmlEntities(value) : undefined
}

function getToolParameterSchema(
  tools: ToolDefinition[] | undefined,
  toolName: string,
  parameterName: string,
): Record<string, unknown> | undefined {
  const properties = tools?.find((tool) => tool.function.name === toolName)?.function.parameters.properties
  const schema = properties?.[parameterName]
  return schema && typeof schema === "object" && !Array.isArray(schema)
    ? (schema as Record<string, unknown>)
    : undefined
}

function parseValueWithoutSchema(parameterName: string, value: string): unknown {
  const trimmed = value.trim()
  if (!trimmed) {
    return value
  }

  if (BOOLEAN_PARAMETER_NAMES.has(parameterName)) {
    if (/^true$/i.test(trimmed)) return true
    if (/^false$/i.test(trimmed)) return false
  }

  if (INTEGER_PARAMETER_NAMES.has(parameterName)) {
    const parsed = Number.parseInt(trimmed, 10)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed) as unknown
    } catch {
      return value
    }
  }

  return value
}

function parseParameterValue(
  rawValue: string,
  attrs: string,
  toolName: string,
  parameterName: string,
  tools: ToolDefinition[] | undefined,
): unknown {
  const value = decodeXmlEntities(rawValue).trim()
  const explicitString = readAttribute(attrs, "string")
  if (explicitString === "true") {
    return value
  }

  const schema = getToolParameterSchema(tools, toolName, parameterName)
  switch (schema?.type) {
    case "string":
      return value
    case "integer": {
      const parsed = Number.parseInt(value, 10)
      return Number.isFinite(parsed) ? parsed : value
    }
    case "number": {
      const parsed = Number(value)
      return Number.isFinite(parsed) ? parsed : value
    }
    case "boolean":
      if (/^true$/i.test(value)) return true
      if (/^false$/i.test(value)) return false
      return value
    case "array":
    case "object":
      try {
        return JSON.parse(value) as unknown
      } catch {
        return value
      }
    default:
      return parseValueWithoutSchema(parameterName, value)
  }
}

function parseInvokesFromNormalizedMarkup(
  normalized: string,
  tools?: ToolDefinition[],
): ParsedContentToolCall[] {
  const calls: ParsedContentToolCall[] = []
  const invokePattern = /<invoke\b([^>]*)>([\s\S]*?)<\/invoke>/gi
  let invokeMatch: RegExpExecArray | null

  while ((invokeMatch = invokePattern.exec(normalized))) {
    const attrs = invokeMatch[1] ?? ""
    const name = readAttribute(attrs, "name")?.trim()
    if (!name) {
      continue
    }

    const args: Record<string, unknown> = {}
    const body = invokeMatch[2] ?? ""
    const parameterPattern = /<parameter\b([^>]*)>([\s\S]*?)<\/parameter>/gi
    let parameterMatch: RegExpExecArray | null

    while ((parameterMatch = parameterPattern.exec(body))) {
      const parameterAttrs = parameterMatch[1] ?? ""
      const parameterName = readAttribute(parameterAttrs, "name")?.trim()
      if (!parameterName) {
        continue
      }

      args[parameterName] = parseParameterValue(
        parameterMatch[2] ?? "",
        parameterAttrs,
        name,
        parameterName,
        tools,
      )
    }

    calls.push({ name, arguments: args })
  }

  return calls
}

function findToolBlockStart(text: string): number {
  const patterns = [
    /<\s*minimax:tool_call\b/i,
    new RegExp(String.raw`<\s*${DSML_PREFIX_PATTERN}(tool_calls|function_calls)\s*>`, "i"),
    /<\s*tool_calls\s*>/i,
  ]
  const starts = patterns
    .map((pattern) => {
      const match = pattern.exec(text)
      return match ? match.index : -1
    })
    .filter((index) => index >= 0)

  return starts.length > 0 ? Math.min(...starts) : -1
}

function findCompleteToolBlockAtStart(text: string): ToolBlockMatch | null {
  const endPatterns = [
    /<\s*\/\s*minimax:tool_call\s*>/i,
    new RegExp(String.raw`<\s*\/\s*${DSML_PREFIX_PATTERN}(tool_calls|function_calls)\s*>`, "i"),
    /<\s*\/\s*tool_calls\s*>/i,
  ]

  for (const pattern of endPatterns) {
    const match = pattern.exec(text)
    if (match) {
      const end = match.index + match[0].length
      return { start: 0, end, text: text.slice(0, end) }
    }
  }

  return null
}

function extractToolBlocks(text: string): { content: string; blocks: string[] } {
  let cursor = 0
  let content = ""
  const blocks: string[] = []

  while (cursor < text.length) {
    const remaining = text.slice(cursor)
    const start = findToolBlockStart(remaining)
    if (start < 0) {
      content += remaining
      break
    }

    content += remaining.slice(0, start)
    const afterStart = remaining.slice(start)
    const block = findCompleteToolBlockAtStart(afterStart)
    if (!block) {
      content += afterStart
      break
    }

    blocks.push(block.text)
    cursor += start + block.end
  }

  return { content, blocks }
}

export function parseContentToolCallsFromText(
  text: string,
  tools?: ToolDefinition[],
): ParsedContentToolCall[] {
  const { blocks } = extractToolBlocks(text)
  return blocks.flatMap((block) => parseInvokesFromNormalizedMarkup(normalizeToolMarkup(block), tools))
}

export function stripContentToolCallBlocks(text: string): string {
  return extractToolBlocks(text).content
}

export function parsedContentToolCallToRequest(
  call: ParsedContentToolCall,
  id: string,
): ToolCallRequest {
  return {
    id,
    type: "function",
    function: {
      name: call.name,
      arguments: JSON.stringify(call.arguments),
    },
  }
}

export function parseToolArgumentsFromMarkup(
  toolName: string,
  argumentsText: string,
  tools?: ToolDefinition[],
): Record<string, unknown> | null {
  const hasParameterMarkup =
    /<\s*parameter\b/i.test(argumentsText) ||
    new RegExp(String.raw`<\s*${DSML_PREFIX_PATTERN}parameter\b`, "i").test(argumentsText)
  if (!hasParameterMarkup) {
    return null
  }

  const escapedToolName = toolName
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
  const normalized = normalizeToolMarkup(
    `<tool_calls><invoke name="${escapedToolName}">${argumentsText}</invoke></tool_calls>`,
  )
  const call = parseInvokesFromNormalizedMarkup(normalized, tools)[0]
  return call?.name === toolName ? call.arguments : null
}

export class StreamingContentToolCallExtractor {
  private buffer = ""
  private insideToolBlock = false

  constructor(private readonly tools?: ToolDefinition[]) {}

  process(delta: string): ContentToolCallChunk {
    this.buffer += delta
    return this.drain(false)
  }

  finish(): ContentToolCallChunk {
    return this.drain(true)
  }

  private drain(final: boolean): ContentToolCallChunk {
    let contentDelta = ""
    const toolCalls: ParsedContentToolCall[] = []

    while (this.buffer) {
      if (!this.insideToolBlock) {
        const start = findToolBlockStart(this.buffer)
        if (start < 0) {
          if (final) {
            contentDelta += this.buffer
            this.buffer = ""
          } else if (this.buffer.length > TOOL_MARKER_TAIL_LENGTH) {
            contentDelta += this.buffer.slice(0, -TOOL_MARKER_TAIL_LENGTH)
            this.buffer = this.buffer.slice(-TOOL_MARKER_TAIL_LENGTH)
          }
          break
        }

        contentDelta += this.buffer.slice(0, start)
        this.buffer = this.buffer.slice(start)
        this.insideToolBlock = true
      }

      const block = findCompleteToolBlockAtStart(this.buffer)
      if (!block) {
        if (final) {
          contentDelta += this.buffer
          this.buffer = ""
          this.insideToolBlock = false
        }
        break
      }

      toolCalls.push(...parseInvokesFromNormalizedMarkup(normalizeToolMarkup(block.text), this.tools))
      this.buffer = this.buffer.slice(block.end)
      this.insideToolBlock = false
    }

    return { contentDelta, toolCalls }
  }
}
