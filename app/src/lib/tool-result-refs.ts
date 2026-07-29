import {
  executeRegisteredTool,
  type AiToolContext,
} from "@/lib/ai-tools/registry"
import { getToolResultByteLength } from "@/lib/tool-result-budget"
import { sha256Text } from "@/lib/text-artifacts"
import { normalizePath } from "@/lib/path-utils"

export interface ToolResultRef {
  refId: string
  conversationId: string
  messageId: string
  casePath: string
  toolName: string
  args: Record<string, unknown>
  createdAt: number
  sourceHash?: string
  size: number
}

export interface ToolResultRefResolution {
  ref: ToolResultRef
  result: string
  stale: boolean
}

const refsById = new Map<string, ToolResultRef>()
const refsByConversation = new Map<string, string[]>()
let registryEpoch = 0
const REPLAYABLE_TOOL_NAMES = new Set([
  "read_file",
  "list_directory",
  "search_in_directory",
  "read_memory",
])

export function canRegisterToolResultRef(toolName: string): boolean {
  return REPLAYABLE_TOOL_NAMES.has(toolName)
}

function createRefId(): string {
  const random = new Uint8Array(4)
  crypto.getRandomValues(random)
  return `ref-${[...random].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`
}

function nextUniqueRefId(): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const refId = createRefId()
    if (!refsById.has(refId)) {
      return refId
    }
  }

  return `ref-${Date.now().toString(16).slice(-8)}`
}

function cloneArgs(args: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(args)) as Record<string, unknown>
}

export async function registerToolResultRef(input: {
  conversationId: string
  messageId: string
  casePath: string
  toolName: string
  args: Record<string, unknown>
  result: string
}): Promise<ToolResultRef> {
  if (!canRegisterToolResultRef(input.toolName)) {
    throw new Error("REF_TOOL_NOT_REPLAYABLE")
  }
  const registrationEpoch = registryEpoch
  const sourceHash = input.toolName === "read_file" ? await sha256Text(input.result) : undefined
  if (registrationEpoch !== registryEpoch) {
    throw new Error("REF_REGISTRY_RESET")
  }
  const ref: ToolResultRef = {
    refId: nextUniqueRefId(),
    conversationId: input.conversationId,
    messageId: input.messageId,
    casePath: input.casePath,
    toolName: input.toolName,
    args: cloneArgs(input.args),
    createdAt: Date.now(),
    sourceHash,
    size: getToolResultByteLength(input.result),
  }

  refsById.set(ref.refId, ref)
  const conversationRefs = refsByConversation.get(ref.conversationId) ?? []
  conversationRefs.push(ref.refId)
  refsByConversation.set(ref.conversationId, conversationRefs)
  return ref
}

export function getToolResultRef(refId: string): ToolResultRef | undefined {
  return refsById.get(refId)
}

export async function resolveToolResultRef(
  refId: string,
  ctx: AiToolContext,
): Promise<ToolResultRefResolution> {
  const ref = refsById.get(refId)
  if (!ref) {
    throw new Error("REF_NOT_FOUND")
  }
  if (
    !ctx.conversationId
    || ref.conversationId !== ctx.conversationId
    || normalizePath(ref.casePath) !== normalizePath(ctx.casePath)
  ) {
    throw new Error("REF_SCOPE_MISMATCH")
  }
  if (!canRegisterToolResultRef(ref.toolName)) {
    throw new Error("REF_TOOL_NOT_REPLAYABLE")
  }

  const result = await executeRegisteredTool(ref.toolName, ref.args, {
    ...ctx,
    casePath: ctx.casePath,
  })
  const resultText = typeof result === "string" ? result : JSON.stringify(result, null, 2)
  const stale = Boolean(
    ref.toolName === "read_file" &&
      ref.sourceHash &&
      await sha256Text(resultText) !== ref.sourceHash,
  )

  return {
    ref,
    result: resultText,
    stale,
  }
}

export function clearToolResultRefs(conversationId?: string): void {
  registryEpoch += 1
  if (!conversationId) {
    refsById.clear()
    refsByConversation.clear()
    return
  }

  for (const refId of refsByConversation.get(conversationId) ?? []) {
    refsById.delete(refId)
  }
  refsByConversation.delete(conversationId)
}
