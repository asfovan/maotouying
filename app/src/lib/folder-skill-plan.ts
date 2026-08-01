import PQueue from "p-queue"
import { listDirectoryEntries } from "@/commands/fs"
import { getPdfPageCount } from "@/commands/documents"
import { createAppError } from "@/lib/app-error"
import { isLlmAccessError } from "@/lib/llm-access"
import { streamChat, type ChatMessage } from "@/lib/llm-client"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { getExtension } from "@/lib/ai-tools/shared/common"
import { normalizePath, relativePath, resolvePath } from "@/lib/path-utils"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import type { Skill } from "@/lib/skill-types"
import {
  estimateTextTokens,
  getEffectiveInputTokenBudget,
} from "@/lib/llm-context-budget"
import {
  FOLDER_SKILL_BATCH_SIZE,
  FOLDER_SKILL_CONFIRM_FILE_COUNT,
  FOLDER_SKILL_CONFIRM_PDF_PAGES,
  FOLDER_SKILL_CONFIRM_TOTAL_BYTES,
  FOLDER_SKILL_MAX_ENTRIES,
  FOLDER_SKILL_SUPPORTED_EXTENSIONS,
  type FolderSkillExecutionPlan,
  type FolderSkillFileSnapshot,
  type FolderSkillStrategy,
  type FolderSkillWorkload,
} from "@/lib/folder-skill-types"

const SUPPORTED_EXTENSIONS = new Set<string>(FOLDER_SKILL_SUPPORTED_EXTENSIONS)
const COMPREHENSIVE_TERMS = /(?:全部|所有|逐份|逐个|每份|全面|完整|无遗漏|全量|遍历)/
const MAX_PLANNER_PATHS = 500

export interface FolderSkillStrategyDecision {
  strategy: FolderSkillStrategy
  reason: string
  searchTerms: string[]
}

interface PlannerInput {
  skillName: string
  skillDescription: string
  renderedWorkflow: string
  workload: FolderSkillWorkload
}

function createPlanId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `folder-plan-${crypto.randomUUID()}`
  }
  return `folder-plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function sanitizeSearchTerms(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  return Array.from(new Set(
    value
      .map((item) => typeof item === "string" ? item.trim() : "")
      .filter((item) => item.length >= 2 && item.length <= 80),
  )).slice(0, 8)
}

function stripCodeFence(content: string): string {
  const trimmed = content.trim()
  return trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1]?.trim() ?? trimmed
}

function parsePlannerResponse(content: string): FolderSkillStrategyDecision | null {
  const normalized = stripCodeFence(content)
  const start = normalized.indexOf("{")
  const end = normalized.lastIndexOf("}")
  const candidate = start >= 0 && end >= start ? normalized.slice(start, end + 1) : normalized
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>
    if (parsed.strategy !== "comprehensive" && parsed.strategy !== "retrieval") {
      return null
    }
    const reason = typeof parsed.reason === "string" ? parsed.reason.trim() : ""
    const searchTerms = sanitizeSearchTerms(parsed.searchTerms)
    if (!reason || (parsed.strategy === "retrieval" && searchTerms.length === 0)) {
      return null
    }
    return { strategy: parsed.strategy, reason, searchTerms }
  } catch {
    return null
  }
}

function truncateTextToTokens(text: string, maxTokens: number): string {
  if (estimateTextTokens(text) <= maxTokens) return text
  let low = 0
  let high = text.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (estimateTextTokens(text.slice(0, middle)) <= maxTokens) low = middle
    else high = middle - 1
  }
  return `${text.slice(0, low)}\n[内容已按规划器 token 预算截断]`
}

function plannerMessages(input: PlannerInput, config: LlmConfig): ChatMessage[] {
  const extensions = new Map<string, number>()
  for (const file of input.workload.files) {
    extensions.set(file.extension || "无扩展名", (extensions.get(file.extension || "无扩展名") ?? 0) + 1)
  }
  const effectiveBudget = getEffectiveInputTokenBudget(config)
  const perTextBudget = Math.max(2_000, Math.floor(effectiveBudget * 0.18))
  const payload = {
    skillName: input.skillName,
    skillDescription: truncateTextToTokens(input.skillDescription, perTextBudget),
    renderedWorkflow: truncateTextToTokens(input.renderedWorkflow, perTextBudget),
    statistics: {
      totalFiles: input.workload.totalFiles,
      supportedFiles: input.workload.supportedFiles,
      unsupportedFiles: input.workload.unsupportedFiles,
      unreadableFiles: input.workload.unreadableFiles,
      totalBytes: input.workload.totalBytes,
      pdfFiles: input.workload.pdfFiles,
      pdfTotalPages: input.workload.pdfTotalPages,
      extensions: Object.fromEntries(extensions),
    },
    paths: [] as string[],
    pathsTruncated: false,
  }
  const payloadBudget = Math.max(4_000, Math.floor(effectiveBudget * 0.65))
  for (const file of input.workload.files.slice(0, MAX_PLANNER_PATHS)) {
    payload.paths.push(file.relativePath)
    if (estimateTextTokens(JSON.stringify(payload)) > payloadBudget) {
      payload.paths.pop()
      break
    }
  }
  payload.pathsTruncated = input.workload.files.length > payload.paths.length

  return [
    {
      role: "system",
      content: [
        "你是文件夹技能的元数据规划器。只能依据技能文本和目录元数据选择处理策略，禁止索取或推断文件正文。",
        "comprehensive 表示逐份处理全部支持文件；retrieval 表示先按路径、文件名和目录搜索定位相关文件，再精读命中文件。",
        "只有任务明显是定向查询、专题核对或寻找特定事实时才选 retrieval；拿不准时选 comprehensive。",
        "只输出 JSON：{\"strategy\":\"comprehensive|retrieval\",\"reason\":\"string\",\"searchTerms\":[\"string\"]}",
      ].join("\n"),
    },
    {
      role: "user",
      content: JSON.stringify(payload),
    },
  ]
}

async function callMetadataPlanner(
  input: PlannerInput,
  config: LlmConfig,
  signal?: AbortSignal,
): Promise<FolderSkillStrategyDecision | null> {
  if (validateChatLlmConfig(config)) {
    return null
  }
  let response = ""
  let streamError: Error | null = null
  let finishReason: "stop" | "tool_calls" | "length" | null = null
  await streamChat(
    config,
    plannerMessages(input, config),
    {
      onToken: (token) => {
        response += token
      },
      onDone: () => {},
      onError: (error) => {
        streamError = error
      },
      onFinishReason: (reason) => {
        finishReason = reason
      },
    },
    { signal },
  )
  if (streamError) {
    throw streamError
  }
  if (finishReason === "length") return null
  return parsePlannerResponse(response)
}

export async function decideFolderSkillStrategy(
  input: PlannerInput,
  options: {
    signal?: AbortSignal
    planner?: (input: PlannerInput) => Promise<FolderSkillStrategyDecision | null>
  } = {},
): Promise<FolderSkillStrategyDecision> {
  if (COMPREHENSIVE_TERMS.test(input.renderedWorkflow)) {
    return {
      strategy: "comprehensive",
      reason: "技能工作流程包含明确的全量覆盖要求。",
      searchTerms: [],
    }
  }

  try {
    const decision = options.planner
      ? await options.planner(input)
      : await callMetadataPlanner(input, useAppStore.getState().llmConfig, options.signal)
    if (decision?.strategy === "comprehensive") {
      return { ...decision, searchTerms: [] }
    }
    if (decision?.strategy === "retrieval" && decision.searchTerms.length > 0) {
      return decision
    }
  } catch (error) {
    if (isLlmAccessError(error)) throw error
    // 规划失败按安全默认值回退，不阻断技能运行。
  }

  return {
    strategy: "comprehensive",
    reason: "元数据规划未返回有效结果，已按全面模式处理以避免遗漏。",
    searchTerms: [],
  }
}

function fingerprintText(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  for (const byte of bytes) {
    hash ^= BigInt(byte)
    hash = BigInt.asUintN(64, hash * prime)
  }
  return hash.toString(16).padStart(16, "0")
}

export function fingerprintFolderWorkload(workload: FolderSkillWorkload): string {
  const entries = [...workload.files]
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"))
    .map((file) => [
      file.relativePath,
      file.sizeBytes,
      file.modifiedNs,
      file.pdfPages,
      file.supported,
      file.statisticsError ?? null,
    ])
  return fingerprintText(JSON.stringify({
    entries,
    scanIssues: workload.scanIssues,
  }))
}

export async function scanFolderSkillWorkload(params: {
  casePath: string
  targetDirectory: string
  signal?: AbortSignal
}): Promise<{ workload: FolderSkillWorkload; directoryFingerprint: string }> {
  const casePath = resolvePath(params.casePath)
  const targetDirectory = resolvePath(params.targetDirectory)
  const targetRelative = relativePath(casePath, targetDirectory)
  if (targetRelative === null) {
    throw createAppError("PATH_OUT_OF_CASE", "文件夹技能目标目录已超出当前案件。")
  }

  const listing = await listDirectoryEntries(targetDirectory, {
    recursive: true,
    maxEntries: FOLDER_SKILL_MAX_ENTRIES,
  })
  if (listing.truncated) {
    throw createAppError(
      "INPUT_TOO_HEAVY",
      `目录超过 ${FOLDER_SKILL_MAX_ENTRIES.toLocaleString()} 个条目的处理上限。`,
      { hint: "请缩小到更具体的子文件夹后重试。" },
    )
  }

  const scanIssues = [...(listing.issues ?? [])]
  const rawFiles = listing.entries
    .filter((entry) => !entry.is_dir)
    .filter((entry) => {
      const relative = relativePath(casePath, entry.path)
      return Boolean(
        relative
        && !relative.startsWith(".zhenguo/")
        && !relative.includes("/.versions/"),
      )
    })
    .sort((left, right) => left.path.localeCompare(right.path, "zh-CN"))

  const queue = new PQueue({ concurrency: 4 })
  const files = await Promise.all(rawFiles.map((entry) => queue.add(async (): Promise<FolderSkillFileSnapshot> => {
    if (params.signal?.aborted) {
      throw createAppError("ABORTED", "操作已取消。")
    }
    const relative = relativePath(casePath, entry.path)
    if (!relative) {
      throw createAppError("PATH_OUT_OF_CASE", `目录清单包含无效文件：${entry.path}`)
    }
    const extension = getExtension(entry.path).replace(/^\./, "").toLowerCase()
    const supported = SUPPORTED_EXTENSIONS.has(extension)
    let pdfPages: number | null = extension === "pdf" && supported ? null : 0
    let statisticsError: string | undefined
    if (extension === "pdf" && supported) {
      try {
        pdfPages = await getPdfPageCount(entry.path)
      } catch (error) {
        statisticsError = error instanceof Error ? error.message : String(error)
      }
    }
    if (typeof entry.size !== "number") {
      statisticsError ??= "无法统计文件大小"
    }
    if (typeof entry.modified_ns !== "string") {
      statisticsError ??= "无法统计文件修改时间"
    }
    return {
      path: normalizePath(entry.path),
      relativePath: normalizePath(relative),
      sizeBytes: typeof entry.size === "number" ? entry.size : null,
      modifiedNs: typeof entry.modified_ns === "string" ? entry.modified_ns : null,
      extension,
      supported,
      pdfPages,
      ...(statisticsError ? { statisticsError } : {}),
    }
  })))

  const workload: FolderSkillWorkload = {
    totalFiles: files.length + scanIssues.length,
    supportedFiles: files.filter((file) => file.supported).length,
    unsupportedFiles: files.filter((file) => !file.supported).length,
    unreadableFiles: files.filter((file) => Boolean(file.statisticsError)).length + scanIssues.length,
    totalBytes: files.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0),
    pdfFiles: files.filter((file) => file.extension === "pdf" && file.supported).length,
    pdfTotalPages: files.reduce((sum, file) => sum + (file.pdfPages ?? 0), 0),
    unknownSizeFiles: files.filter((file) => file.sizeBytes === null).length,
    unknownModifiedFiles: files.filter((file) => file.modifiedNs === null).length,
    unknownPdfPageFiles: files.filter((file) => file.extension === "pdf" && file.pdfPages === null).length,
    scanIssueCount: scanIssues.length,
    files,
    scanIssues,
  }
  return { workload, directoryFingerprint: fingerprintFolderWorkload(workload) }
}

function confirmationReasons(workload: FolderSkillWorkload): string[] {
  const reasons: string[] = []
  if (workload.totalFiles > FOLDER_SKILL_CONFIRM_FILE_COUNT) {
    reasons.push(`文件数超过 ${FOLDER_SKILL_CONFIRM_FILE_COUNT} 个`)
  }
  if (workload.totalBytes > FOLDER_SKILL_CONFIRM_TOTAL_BYTES) {
    reasons.push("材料总大小超过 100 MB")
  }
  if (workload.pdfTotalPages > FOLDER_SKILL_CONFIRM_PDF_PAGES) {
    reasons.push(`PDF 总页数超过 ${FOLDER_SKILL_CONFIRM_PDF_PAGES} 页`)
  }
  if (workload.unsupportedFiles > 0) {
    reasons.push(`有 ${workload.unsupportedFiles} 个文件格式暂不支持，将跳过`)
  }
  if (
    workload.unreadableFiles > 0
    || workload.unknownSizeFiles > 0
    || workload.unknownModifiedFiles > 0
    || workload.unknownPdfPageFiles > 0
  ) {
    reasons.push("存在无法读取或无法完整统计的材料")
  }
  return reasons
}

export async function createFolderSkillExecutionPlan(params: {
  casePath: string
  targetDirectory: string
  skill: Skill
  renderedWorkflow: string
  signal?: AbortSignal
  planner?: (input: PlannerInput) => Promise<FolderSkillStrategyDecision | null>
}): Promise<FolderSkillExecutionPlan> {
  const snapshot = await scanFolderSkillWorkload(params)
  const decision = await decideFolderSkillStrategy({
    skillName: params.skill.name,
    skillDescription: params.skill.description,
    renderedWorkflow: params.renderedWorkflow,
    workload: snapshot.workload,
  }, {
    signal: params.signal,
    planner: params.planner,
  })
  const reasons = confirmationReasons(snapshot.workload)
  const estimatedFiles = decision.strategy === "comprehensive"
    ? snapshot.workload.supportedFiles
    : Math.min(snapshot.workload.supportedFiles, Math.max(FOLDER_SKILL_BATCH_SIZE, decision.searchTerms.length * 5))

  return {
    planId: createPlanId(),
    casePath: normalizePath(resolvePath(params.casePath)),
    targetDirectory: normalizePath(resolvePath(params.targetDirectory)),
    instruction: params.renderedWorkflow,
    strategy: decision.strategy,
    strategyReason: decision.reason,
    searchTerms: decision.searchTerms,
    workload: snapshot.workload,
    directoryFingerprint: snapshot.directoryFingerprint,
    batchSize: FOLDER_SKILL_BATCH_SIZE,
    estimatedBatchCount: Math.max(1, Math.ceil(estimatedFiles / FOLDER_SKILL_BATCH_SIZE)),
    requiresConfirmation: reasons.length > 0,
    confirmationReasons: reasons,
    userConfirmedSkipped: false,
    createdAt: new Date().toISOString(),
  }
}

export async function refreshFolderSkillExecutionPlan(
  plan: FolderSkillExecutionPlan,
  signal?: AbortSignal,
): Promise<FolderSkillExecutionPlan> {
  const snapshot = await scanFolderSkillWorkload({
    casePath: plan.casePath,
    targetDirectory: plan.targetDirectory,
    signal,
  })
  const reasons = confirmationReasons(snapshot.workload)
  const estimatedFiles = plan.strategy === "comprehensive"
    ? snapshot.workload.supportedFiles
    : Math.min(snapshot.workload.supportedFiles, Math.max(FOLDER_SKILL_BATCH_SIZE, plan.searchTerms.length * 5))
  return {
    ...plan,
    planId: createPlanId(),
    workload: snapshot.workload,
    directoryFingerprint: snapshot.directoryFingerprint,
    estimatedBatchCount: Math.max(1, Math.ceil(estimatedFiles / plan.batchSize)),
    requiresConfirmation: reasons.length > 0,
    confirmationReasons: reasons,
    userConfirmedSkipped: false,
    createdAt: new Date().toISOString(),
  }
}

export function buildFolderSkillExecutionAddon(
  baseAddon: string,
  plan: FolderSkillExecutionPlan,
  resumeTaskId?: string,
): string {
  const strategyInstruction = plan.strategy === "comprehensive"
    ? "必须对计划中的全部支持文件执行全面分批分析，不得只处理首批或抽样文件。"
    : `执行相关材料分析：先按文件名、路径和目录搜索词（${plan.searchTerms.join("、")}）筛选，再精读命中文件；不得声称覆盖全部材料。`
  return [
    baseAddon,
    "以下为系统生成的文件夹技能执行计划，必须严格遵守：",
    `planId：${plan.planId}`,
    `目标目录：${plan.targetDirectory}`,
    `策略：${plan.strategy}`,
    `策略原因：${plan.strategyReason}`,
    "文件数量、批大小和覆盖范围只以本执行计划为准；技能正文中的固定抽样数量或旧版 read_file 建议一律忽略。",
    strategyInstruction,
    `调用 run_batch_analysis 时必须传 folder_plan_id=${plan.planId}${resumeTaskId ? `、resume_task_id=${resumeTaskId}` : ""}。`,
    "批处理返回后，最终答复必须按返回的覆盖报告明确列出总数、完成、失败、跳过、待处理和处理模式；只有全面模式且 pending=0、failed=0、无未确认跳过时，才可称为全面分析完成。",
  ].filter(Boolean).join("\n\n")
}
