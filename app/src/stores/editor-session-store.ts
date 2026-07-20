import { invoke } from "@tauri-apps/api/core"
import { create } from "zustand"
import { getFileName, resolvePath } from "@/lib/path-utils"

export interface DirtyDocument {
  casePath: string
  filePath: string
}

export interface DirtyDocumentFilter extends Partial<DirtyDocument> {
  filePaths?: readonly string[]
}

interface EditorSessionState {
  dirtyDocuments: Record<string, DirtyDocument>
  markDirty: (document: DirtyDocument) => void
  clearDirty: (casePath: string, filePath: string) => void
  clearMatching: (filter?: DirtyDocumentFilter) => void
}

function documentKey(casePath: string, filePath: string): string {
  return `${resolvePath(casePath)}::${resolvePath(filePath)}`
}

function syncNativeCount(count: number): void {
  void invoke<void>("set_unsaved_document_count", { count }).catch(() => {})
}

function matchesFilter(document: DirtyDocument, filter?: DirtyDocumentFilter): boolean {
  if (!filter) {
    return true
  }
  if (
    filter.casePath
    && resolvePath(document.casePath) !== resolvePath(filter.casePath)
  ) {
    return false
  }
  if (
    filter.filePath
    && resolvePath(document.filePath) !== resolvePath(filter.filePath)
  ) {
    return false
  }
  if (
    filter.filePaths
    && !filter.filePaths.some(
      (filePath) => resolvePath(document.filePath) === resolvePath(filePath),
    )
  ) {
    return false
  }
  return true
}

export const useEditorSessionStore = create<EditorSessionState>((set, get) => ({
  dirtyDocuments: {},
  markDirty: (document) => {
    const key = documentKey(document.casePath, document.filePath)
    if (get().dirtyDocuments[key]) {
      return
    }
    set((state) => ({
      dirtyDocuments: {
        ...state.dirtyDocuments,
        [key]: {
          casePath: resolvePath(document.casePath),
          filePath: resolvePath(document.filePath),
        },
      },
    }))
    syncNativeCount(Object.keys(get().dirtyDocuments).length)
  },
  clearDirty: (casePath, filePath) => {
    const key = documentKey(casePath, filePath)
    if (!get().dirtyDocuments[key]) {
      return
    }
    set((state) => {
      const next = { ...state.dirtyDocuments }
      delete next[key]
      return { dirtyDocuments: next }
    })
    syncNativeCount(Object.keys(get().dirtyDocuments).length)
  },
  clearMatching: (filter) => {
    const next = Object.fromEntries(
      Object.entries(get().dirtyDocuments)
        .filter(([, document]) => !matchesFilter(document, filter)),
    )
    set({ dirtyDocuments: next })
    syncNativeCount(Object.keys(next).length)
  },
}))

export function getDirtyDocuments(filter?: DirtyDocumentFilter): DirtyDocument[] {
  return Object.values(useEditorSessionStore.getState().dirtyDocuments)
    .filter((document) => matchesFilter(document, filter))
}

export function confirmDiscardDirtyDocuments(
  filter?: DirtyDocumentFilter,
): boolean {
  const documents = getDirtyDocuments(filter)
  if (documents.length === 0) {
    return true
  }

  const fileNames = documents
    .slice(0, 3)
    .map((document) => getFileName(document.filePath))
    .join("、")
  const remaining = documents.length > 3 ? ` 等 ${documents.length} 份文档` : ""
  const confirmed = window.confirm(
    `以下文档尚未保存：${fileNames}${remaining}。是否放弃修改并继续？`,
  )
  if (confirmed) {
    useEditorSessionStore.getState().clearMatching(filter)
  }
  return confirmed
}
