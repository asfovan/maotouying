import { create } from "zustand"
import { createDirectory, listDirectory, readFile, writeFile } from "@/commands/fs"
import {
  applyTextReplacements,
  sha256Text,
  type ReviewNote,
  type TextReplacement,
} from "@/lib/text-artifacts"
import { basename, joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { usePermissionStore } from "@/stores/permission-store"
import type { PermissionTag } from "@/lib/permissions"
import { canPersistPermissionAlways } from "@/lib/permissions"
import { assertPatchableTextPath } from "@/lib/text-file-policy"
import { isTimelineEventsRelativePath } from "@/lib/timeline-config"

export interface PendingPatch {
  id: string
  casePath: string
  conversationId: string
  messageId: string
  path: string
  baseSha256: string
  replacements: TextReplacement[]
  summary: string
  reviewNotes: ReviewNote[]
  diffPreview: string
  status: "pending" | "applied" | "rejected" | "stale" | "error"
  createdAt: number
  appliedAt?: number
  recordDir?: string
  error?: string
}

interface AddPendingPatchInput {
  casePath: string
  conversationId: string
  messageId: string
  path: string
  baseSha256: string
  replacements: TextReplacement[]
  summary: string
  reviewNotes: ReviewNote[]
  diffPreview: string
}

interface PendingPatchState {
  patches: PendingPatch[]
  addPendingPatch: (patch: AddPendingPatchInput) => string
  getPendingPatch: (id: string) => PendingPatch | undefined
  markApplied: (id: string, recordDir?: string) => void
  markRejected: (id: string) => void
  markStale: (id: string) => void
  markError: (id: string, error: string) => void
}

export const usePendingPatchStore = create<PendingPatchState>((set, get) => ({
  patches: [],

  addPendingPatch: (patch) => {
    const id = crypto.randomUUID()
    set((state) => ({
      patches: [
        ...state.patches,
        {
          id,
          ...patch,
          status: "pending",
          createdAt: Date.now(),
        },
      ],
    }))
    return id
  },

  getPendingPatch: (id) => get().patches.find((patch) => patch.id === id),

  markApplied: (id, recordDir) =>
    set((state) => ({
      patches: state.patches.map((patch) =>
        patch.id === id
          ? { ...patch, status: "applied", appliedAt: Date.now(), recordDir, error: undefined }
          : patch,
      ),
    })),

  markRejected: (id) =>
    set((state) => ({
      patches: state.patches.map((patch) =>
        patch.id === id ? { ...patch, status: "rejected" } : patch,
      ),
    })),

  markStale: (id) =>
    set((state) => ({
      patches: state.patches.map((patch) =>
        patch.id === id ? { ...patch, status: "stale" } : patch,
      ),
    })),

  markError: (id, error) =>
    set((state) => ({
      patches: state.patches.map((patch) =>
        patch.id === id ? { ...patch, status: "error", error } : patch,
      ),
    })),
}))

export type ApplyPendingPatchResult =
  | { status: "applied" }
  | { status: "stale"; currentSha256: string }
  | { status: "cancelled" }
  | { status: "error"; message: string; restored: boolean }

function getCaseRelativePath(casePath: string, path: string): string {
  return relativePath(casePath, path) ?? normalizePath(path)
}

function isUnderCaseRoot(casePath: string, path: string, root: string): boolean {
  const relative = getCaseRelativePath(casePath, path)
  return relative === root || relative.startsWith(`${root}/`)
}

function getApplyPermissionTag(casePath: string, path: string): PermissionTag {
  if (isUnderCaseRoot(casePath, path, "materials")) {
    return "overwrite_material"
  }
  if (isUnderCaseRoot(casePath, path, "evidence")) {
    return "overwrite_evidence"
  }
  return "overwrite_draft"
}

async function refreshCaseFiles(casePath: string): Promise<void> {
  const appStore = useAppStore.getState()
  appStore.bumpDataVersion()

  if (appStore.currentCase && normalizePath(appStore.currentCase.path) === normalizePath(casePath)) {
    appStore.setFileTree(await listDirectory(casePath))
  }
}

interface PatchRecordInput {
  patch: PendingPatch
  beforeContent: string
  afterContent: string
  beforeSha256: string
  afterSha256: string
  permissionTag: PermissionTag
  permissionDecision: "always" | "once"
  decidedAt: number
  appliedAt: number
}

async function writePatchRecord({
  patch,
  beforeContent,
  afterContent,
  beforeSha256,
  afterSha256,
  permissionTag,
  permissionDecision,
  decidedAt,
  appliedAt,
}: PatchRecordInput): Promise<string> {
  const recordDir = joinPath(patch.casePath, ".zhenguo", "ai-edits", patch.id)
  const beforeDir = joinPath(recordDir, "before")
  const afterDir = joinPath(recordDir, "after")
  const fileName = basename(patch.path)
  const failedIndexes = new Set(applyTextReplacements(beforeContent, patch.replacements).replacementsFailed.map((item) => item.index))

  await createDirectory(recordDir)
  await createDirectory(beforeDir)
  await createDirectory(afterDir)
  await writeFile(joinPath(beforeDir, fileName), beforeContent)
  await writeFile(joinPath(afterDir, fileName), afterContent)
  await writeFile(
    joinPath(recordDir, "record.json"),
    JSON.stringify(
      {
        patchId: patch.id,
        schemaVersion: 1,
        conversationId: patch.conversationId,
        messageId: patch.messageId,
        path: getCaseRelativePath(patch.casePath, patch.path),
        beforeSha256,
        afterSha256,
        summary: patch.summary,
        replacements: patch.replacements.map((replacement, index) => ({
          original: replacement.original,
          replacement: replacement.replacement,
          occurrence: replacement.occurrence,
          reason: replacement.reason,
          applied: !failedIndexes.has(index),
        })),
        reviewNotes: patch.reviewNotes,
        createdAt: patch.createdAt,
        appliedAt,
        appliedBy: "user",
        permission: {
          tag: permissionTag,
          decision: permissionDecision,
          decidedAt,
        },
      },
      null,
      2,
    ),
  )

  return recordDir
}

export async function applyPendingPatch(patchId: string): Promise<ApplyPendingPatchResult> {
  const store = usePendingPatchStore.getState()
  const patch = store.getPendingPatch(patchId)

  if (!patch || patch.status !== "pending") {
    return { status: "cancelled" }
  }

  try {
    assertPatchableTextPath(patch.path)
    if (isTimelineEventsRelativePath(getCaseRelativePath(patch.casePath, patch.path))) {
      throw new Error("PERMISSION_DENIED: 时间线事件 JSON 只能通过时间线工作流修改。")
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    store.markError(patch.id, message)
    return { status: "error", message, restored: true }
  }

  const currentContent = await readFile(patch.path)
  const currentSha256 = await sha256Text(currentContent)

  if (currentSha256 !== patch.baseSha256) {
    store.markStale(patch.id)
    return { status: "stale", currentSha256 }
  }

  const permissionTag = getApplyPermissionTag(patch.casePath, patch.path)
  const decidedAt = Date.now()
  const decision = await usePermissionStore.getState().requestPermission(permissionTag, {
    title: permissionTag === "overwrite_material"
      ? "AI 想要覆盖原始材料"
      : permissionTag === "overwrite_evidence"
        ? "AI 想要覆盖证据材料"
        : "AI 想要覆盖草稿",
    description: permissionTag === "overwrite_material" || permissionTag === "overwrite_evidence"
      ? "这将修改原始材料或证据，请仔细确认。"
      : "允许后将自动记住此选择，后续覆盖草稿不再询问。",
    path: patch.path,
  })
  if (decision === "reject") {
    return { status: "cancelled" }
  }

  const result = applyTextReplacements(currentContent, patch.replacements)
  const afterSha256 = await sha256Text(result.text)
  await writeFile(patch.path, result.text)
  const permissionDecision =
    canPersistPermissionAlways(permissionTag) &&
    usePermissionStore.getState().alwaysAllowed.includes(permissionTag)
      ? "always"
      : "once"
  const appliedAt = Date.now()

  let recordDir: string
  try {
    recordDir = await writePatchRecord({
      patch,
      beforeContent: currentContent,
      afterContent: result.text,
      beforeSha256: currentSha256,
      afterSha256,
      permissionTag,
      permissionDecision,
      decidedAt,
      appliedAt,
    })
  } catch (recordError) {
    const message = recordError instanceof Error ? recordError.message : String(recordError)
    try {
      await writeFile(patch.path, currentContent)
      store.markError(patch.id, `补丁记录写入失败，文件已恢复：${message}`)
      return {
        status: "error",
        message: `补丁记录写入失败，文件已恢复：${message}`,
        restored: true,
      }
    } catch (restoreError) {
      const restoreMessage = restoreError instanceof Error ? restoreError.message : String(restoreError)
      store.markError(patch.id, `补丁记录写入失败，且自动恢复失败：${message}；${restoreMessage}`)
      return {
        status: "error",
        message: `补丁记录写入失败，且自动恢复失败：${message}；${restoreMessage}`,
        restored: false,
      }
    }
  }

  store.markApplied(patch.id, recordDir)
  await refreshCaseFiles(patch.casePath)

  return { status: "applied" }
}
