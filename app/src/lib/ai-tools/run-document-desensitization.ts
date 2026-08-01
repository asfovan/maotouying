import type { AiToolDef } from "@/lib/ai-tools/registry"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { getRequiredString } from "@/lib/ai-tools/shared/common"
import {
  runDocumentDesensitizationTask,
  type DesensitizationTaskInput,
} from "@/lib/document-desensitization-task"
import { getWorkflowActionDecision } from "@/lib/workflow-authorization"
import { normalizeLlmAccessError } from "@/lib/llm-access"
import { useAuthStore } from "@/stores/auth-store"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"
import type {
  CustomDesensitizationField,
  DesensitizationFieldId,
  DocumentDesensitizationConfig,
} from "@/lib/document-desensitization-prompts"

const FIELD_IDS = new Set<DesensitizationFieldId>([
  "company_name",
  "unified_credit_code",
  "personal_name",
  "id_number",
  "phone_number",
  "birth_date",
  "address",
  "case_number",
  "document_number",
  "bill_number",
])

function parseCustomFields(value: unknown): CustomDesensitizationField[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  return value.flatMap((item, index): CustomDesensitizationField[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return []
    }

    const field = item as Record<string, unknown>
    const title = typeof field.title === "string" ? field.title.trim() : ""
    const description = typeof field.description === "string" ? field.description.trim() : ""
    if (!title || !description) {
      return []
    }

    return [{
      id: typeof field.id === "string" && field.id.trim()
        ? field.id.trim()
        : `custom-${index + 1}`,
      title,
      description,
    }]
  })
}

function parseSelectedFieldIds(value: unknown): DesensitizationFieldId[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  return value.filter((item): item is DesensitizationFieldId =>
    typeof item === "string" && FIELD_IDS.has(item as DesensitizationFieldId),
  )
}

function parseArgs(args: Record<string, unknown>): DesensitizationTaskInput {
  const configOverride =
    args.configOverride && typeof args.configOverride === "object" && !Array.isArray(args.configOverride)
      ? args.configOverride as Record<string, unknown>
      : undefined
  const outputMode = args.outputMode === "patch_proposal" ? "patch_proposal" : "new_draft"

  const selectedFieldIds = parseSelectedFieldIds(configOverride?.selectedFieldIds)
  const customFields = parseCustomFields(configOverride?.customFields)
  const hasUsableOverride = Boolean(selectedFieldIds?.length || customFields?.length)

  return {
    path: getRequiredString(args, "path"),
    outputMode,
    configOverride: configOverride && hasUsableOverride
      ? {
        selectedFieldIds,
        customFields,
      }
      : undefined,
  }
}

async function executeRunDocumentDesensitization(
  input: DesensitizationTaskInput,
  casePath: string,
  ctx: { signal?: AbortSignal; onProgress?: (message: string) => void; conversationId?: string; messageId?: string },
): Promise<string> {
  const accessDecision = getWorkflowActionDecision("document_desensitization", "execute")
  if (!accessDecision.allowed) {
    return JSON.stringify(
      {
        ok: false,
        error: {
          code: accessDecision.reason === "disabled"
            ? "WORKFLOW_DISABLED"
            : "WORKFLOW_ENTITLEMENT_REQUIRED",
          message: accessDecision.message,
          retryable: accessDecision.reason === "verification-required"
            || accessDecision.reason === "pending-verification",
          hint: accessDecision.hint,
        },
      },
      null,
      2,
    )
  }

  const userId = useAuthStore.getState().user?.id
  if (typeof userId !== "number") {
    return JSON.stringify(
      {
        ok: false,
        error: {
          code: "AUTH_REQUIRED",
          message: "请先登录后再执行文档脱敏。",
          retryable: true,
        },
      },
      null,
      2,
    )
  }

  let globalConfig: DocumentDesensitizationConfig
  try {
    ctx.onProgress?.("正在加载本账号的全局脱敏配置...")
    globalConfig = await useDocumentDesensitizationStore.getState().ensureGlobalConfig(userId)
  } catch (error) {
    return JSON.stringify(
      {
        ok: false,
        error: {
          code: "MISSING_CONFIG",
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
        },
      },
      null,
      2,
    )
  }

  const path = await assertWithinCase(input.path, casePath)
  const taskInput: DesensitizationTaskInput = {
    ...input,
    path,
    configOverride: {
      selectedFieldIds: input.configOverride?.selectedFieldIds ?? globalConfig.selectedFieldIds,
      fieldOverrides: input.configOverride?.fieldOverrides ?? globalConfig.fieldOverrides,
      customFields: input.configOverride?.customFields ?? globalConfig.customFields,
    },
  }
  const result = await runDocumentDesensitizationTask(
    taskInput,
    {
      casePath,
      abortSignal: ctx.signal,
      conversationId: ctx.conversationId,
      messageId: ctx.messageId,
      onProgress: (progress) => ctx.onProgress?.(progress.message),
    },
  )

  if (result.status === "failed") {
    const code = result.error?.code ?? "DOCUMENT_DESENSITIZATION_FAILED"
    const message = result.error?.message ?? "document desensitization failed"
    if (code === "MEMBERSHIP_REQUIRED") {
      throw normalizeLlmAccessError(new Error(
        message.includes("MEMBERSHIP_REQUIRED") ? message : `MEMBERSHIP_REQUIRED: ${message}`,
      ))!
    }
    return JSON.stringify(
      {
        ok: false,
        error: {
          code,
          message,
          retryable: false,
        },
      },
      null,
      2,
    )
  }

  return JSON.stringify(
    {
      taskId: result.taskId,
      outputPath: result.outputPath,
      historyRecordId: result.historyRecordId,
      patchId: result.patchId,
      bytesWritten: result.bytesWritten,
      replacementCount: result.replacementCount,
      fields: result.fields,
      reviewNotes: result.reviewNotes,
      summary: result.summary,
      warnings: result.warnings ?? [],
    },
    null,
    2,
  )
}

const spec = getToolSpec("run_document_desensitization")

export const runDocumentDesensitizationTool: AiToolDef<Record<string, unknown>, string> = {
  name: "run_document_desensitization",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["write_new_draft"],
  toolsets: ["general_chat", "document_task"],
  execute: (args, ctx) =>
    executeRunDocumentDesensitization(parseArgs(args), ctx.casePath, {
      signal: ctx.signal,
      onProgress: ctx.onProgress,
      conversationId: ctx.conversationId,
      messageId: ctx.messageId,
    }),
}
