import { create } from "zustand"
import { listDirectory } from "@/commands/fs"
import { toAppError } from "@/lib/app-error"
import {
  deleteTimelineWorkspaceFile,
  ensureTimelineWorkspaceFile,
  listTimelineWorkspaceFiles,
} from "@/lib/timeline-files"
import {
  isTimelineRecordCurrent,
  readTimelineIndex,
  removeTimelineRecord,
} from "@/lib/timeline-index"
import { TIMELINE_EXTRACTOR_VERSION } from "@/lib/timeline-config"
import { removeGeneratedTimelineSource } from "@/lib/timeline-events-persistence"
import { getWorkflowActionDecision } from "@/lib/workflow-authorization"
import { normalizePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

export type TimelineFileExtractionStatus = "extracted" | "unextracted"

export interface TimelineFileListEntry {
  absolutePath: string
  relativePath: string
  name: string
  status: TimelineFileExtractionStatus
  statusReason: string
  processedAt?: string
  eventsExtracted: number
}

interface TimelineFilesState {
  casePath: string | null
  files: TimelineFileListEntry[]
  loading: boolean
  importing: boolean
  deletingPath: string | null
  error: string | null
  initializeForCase: (casePath: string | null) => Promise<void>
  refresh: () => Promise<void>
  importFiles: (paths: string[]) => Promise<void>
  deleteFile: (path: string) => Promise<boolean>
}

let refreshGeneration = 0

async function refreshCaseFileTree(casePath: string) {
  const appStore = useAppStore.getState()
  appStore.bumpDataVersion()
  if (normalizePath(appStore.currentCase?.path ?? "") === normalizePath(casePath)) {
    appStore.setFileTree(await listDirectory(casePath))
  }
}

export const useTimelineFilesStore = create<TimelineFilesState>((set, get) => ({
  casePath: null,
  files: [],
  loading: false,
  importing: false,
  deletingPath: null,
  error: null,

  async initializeForCase(casePath) {
    refreshGeneration += 1
    set({
      casePath,
      files: [],
      loading: Boolean(casePath),
      error: null,
      deletingPath: null,
    })
    if (casePath) {
      await get().refresh()
    }
  },

  async refresh() {
    const { casePath } = get()
    if (!casePath) {
      set({ files: [], loading: false, error: null })
      return
    }

    const generation = ++refreshGeneration
    set({ loading: true, error: null })
    try {
      const [workspaceFiles, index] = await Promise.all([
        listTimelineWorkspaceFiles(casePath),
        readTimelineIndex(casePath),
      ])
      const records = new Map(index.processedFiles.map((record) => [record.relativePath, record]))
      const files = workspaceFiles.map((file): TimelineFileListEntry => {
        const record = records.get(file.relativePath)
        const extracted = isTimelineRecordCurrent(
          record,
          file.fingerprint,
          TIMELINE_EXTRACTOR_VERSION,
        )
        let statusReason = "尚未执行时间线提取"
        if (record?.status === "failed") {
          statusReason = record.error ? `上次提取失败：${record.error}` : "上次提取失败"
        } else if (record && record.extractorVersion !== TIMELINE_EXTRACTOR_VERSION) {
          statusReason = "提取器已更新，需要重新提取"
        } else if (record && !extracted) {
          statusReason = "文件内容已变化，需要重新提取"
        } else if (extracted) {
          statusReason = record?.eventsExtracted
            ? `已提取 ${record.eventsExtracted} 条事件`
            : "已完成提取，未发现时间事件"
        }

        return {
          absolutePath: file.absolutePath,
          relativePath: file.relativePath,
          name: file.name,
          status: extracted ? "extracted" : "unextracted",
          statusReason,
          processedAt: record?.processedAt,
          eventsExtracted: record?.eventsExtracted ?? 0,
        }
      })

      if (generation === refreshGeneration && get().casePath === casePath) {
        set({ files, loading: false, error: null })
      }
    } catch (error) {
      if (generation === refreshGeneration && get().casePath === casePath) {
        const appError = toAppError(error)
        set({ files: [], loading: false, error: appError.detail })
      }
    }
  },

  async importFiles(paths) {
    const { casePath } = get()
    if (!casePath || paths.length === 0 || get().importing) {
      return
    }

    set({ importing: true })
    let imported = 0
    let reused = 0
    const failed: string[] = []
    try {
      for (const path of paths) {
        try {
          const result = await ensureTimelineWorkspaceFile(casePath, path)
          if (result.reused) reused += 1
          else imported += 1
        } catch (error) {
          failed.push(`${path}：${toAppError(error).detail}`)
        }
      }

      await refreshCaseFileTree(casePath)
      await get().refresh()
      if (imported > 0) {
        showToast(`已添加 ${imported} 个时间线文件。`, "success")
      } else if (reused > 0 && failed.length === 0) {
        showToast("所选文件已存在，无需重复添加。", "info")
      }
      if (failed.length > 0) {
        showToast(`有 ${failed.length} 个文件未能添加。`, "warning")
      }
    } finally {
      set({ importing: false })
    }
  },

  async deleteFile(path) {
    const { casePath } = get()
    if (!casePath || get().deletingPath) {
      return false
    }

    set({ deletingPath: path })
    try {
      const relative = await deleteTimelineWorkspaceFile(casePath, path)
      await removeTimelineRecord(casePath, relative)

      if (getWorkflowActionDecision("timeline", "mutate").allowed) {
        try {
          await removeGeneratedTimelineSource(casePath, relative)
          const timelineEvents = useTimelineEventsStore.getState()
          if (timelineEvents.casePath === casePath) {
            await timelineEvents.reloadEvents()
          }
        } catch (error) {
          showErrorToast(error, { operation: "同步时间线来源" })
        }
      }

      if (normalizePath(useTimelineEventsStore.getState().previewFile ?? "") === normalizePath(path)) {
        useTimelineEventsStore.getState().setPreviewFile(null)
      }
      await refreshCaseFileTree(casePath)
      await get().refresh()
      showToast("已删除时间线文件副本。", "success")
      return true
    } catch (error) {
      showErrorToast(error, { operation: "删除时间线文件" })
      return false
    } finally {
      set({ deletingPath: null })
    }
  },
}))
