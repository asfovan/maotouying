import { invoke } from "@tauri-apps/api/core"
import { create } from "zustand"
import { getFileName, resolvePath } from "@/lib/path-utils"

export interface DirtyDocument {
  casePath: string
  filePath: string
  ownerId?: string
}

export interface DirtyDocumentFilter extends Partial<DirtyDocument> {
  filePaths?: readonly string[]
  ownerIds?: readonly string[]
}

export interface FileRevision {
  revision: number
  publisherId: string
}

export interface EditorDocumentSnapshot {
  casePath: string
  filePath: string
  ownerId: string
  content: string
  updatedAt: number
}

interface EditorSessionState {
  dirtyDocuments: Record<string, DirtyDocument>
  dirtyOwners: Record<string, string[]>
  editOwners: Record<string, string>
  fileRevisions: Record<string, FileRevision>
  documentSnapshots: Record<string, EditorDocumentSnapshot>
  versionHistoryRequests: Record<string, number>
  markDirty: (document: DirtyDocument) => void
  clearDirty: (casePath: string, filePath: string, ownerId?: string) => void
  clearMatching: (filter?: DirtyDocumentFilter) => void
  claimEdit: (document: Required<DirtyDocument>) => boolean
  releaseEdit: (casePath: string, filePath: string, ownerId: string) => void
  publishFileRevision: (casePath: string, filePath: string, publisherId: string) => void
  publishDocumentSnapshot: (snapshot: EditorDocumentSnapshot) => void
  clearDocumentSnapshot: (casePath: string, filePath: string, ownerId?: string) => void
  requestVersionHistory: (casePath: string, filePath: string) => void
  consumeVersionHistoryRequest: (
    casePath: string,
    filePath: string,
    request: number,
  ) => void
}

export function editorDocumentKey(casePath: string, filePath: string): string {
  return `${resolvePath(casePath)}::${resolvePath(filePath)}`
}

function syncNativeCount(count: number): void {
  void invoke<void>("set_unsaved_document_count", { count }).catch(() => {})
}

function matchesDocumentFilter(document: DirtyDocument, filter?: DirtyDocumentFilter): boolean {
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

function matchingOwners(
  owners: readonly string[],
  filter?: DirtyDocumentFilter,
): string[] {
  if (!filter?.ownerId && !filter?.ownerIds) {
    return [...owners]
  }
  const allowed = new Set([
    ...(filter.ownerId ? [filter.ownerId] : []),
    ...(filter.ownerIds ?? []),
  ])
  return owners.filter((ownerId) => allowed.has(ownerId))
}

export const useEditorSessionStore = create<EditorSessionState>((set, get) => ({
  dirtyDocuments: {},
  dirtyOwners: {},
  editOwners: {},
  fileRevisions: {},
  documentSnapshots: {},
  versionHistoryRequests: {},
  markDirty: (document) => {
    const key = editorDocumentKey(document.casePath, document.filePath)
    const ownerId = document.ownerId ?? "legacy"
    if (get().dirtyOwners[key]?.includes(ownerId)) {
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
      dirtyOwners: {
        ...state.dirtyOwners,
        [key]: [...(state.dirtyOwners[key] ?? []), ownerId],
      },
    }))
    syncNativeCount(Object.keys(get().dirtyDocuments).length)
  },
  clearDirty: (casePath, filePath, ownerId) => {
    const key = editorDocumentKey(casePath, filePath)
    if (!get().dirtyDocuments[key]) {
      return
    }
    set((state) => {
      const nextDocuments = { ...state.dirtyDocuments }
      const nextOwners = { ...state.dirtyOwners }
      const documentSnapshots = { ...state.documentSnapshots }
      if (ownerId) {
        const remainingOwners = (nextOwners[key] ?? []).filter((item) => item !== ownerId)
        if (remainingOwners.length > 0) {
          nextOwners[key] = remainingOwners
          if (documentSnapshots[key]?.ownerId === ownerId) {
            delete documentSnapshots[key]
          }
          return { dirtyDocuments: nextDocuments, dirtyOwners: nextOwners, documentSnapshots }
        }
      }
      delete nextDocuments[key]
      delete nextOwners[key]
      delete documentSnapshots[key]
      return { dirtyDocuments: nextDocuments, dirtyOwners: nextOwners, documentSnapshots }
    })
    syncNativeCount(Object.keys(get().dirtyDocuments).length)
  },
  clearMatching: (filter) => {
    const state = get()
    const dirtyDocuments = { ...state.dirtyDocuments }
    const dirtyOwners = { ...state.dirtyOwners }
    const documentSnapshots = { ...state.documentSnapshots }
    for (const [key, document] of Object.entries(state.dirtyDocuments)) {
      if (!matchesDocumentFilter(document, filter)) {
        continue
      }
      const ownersToClear = matchingOwners(state.dirtyOwners[key] ?? [], filter)
      if (ownersToClear.length === 0) {
        continue
      }
      const remainingOwners = (state.dirtyOwners[key] ?? []).filter(
        (ownerId) => !ownersToClear.includes(ownerId),
      )
      if (remainingOwners.length > 0) {
        dirtyOwners[key] = remainingOwners
      } else {
        delete dirtyDocuments[key]
        delete dirtyOwners[key]
        delete documentSnapshots[key]
      }
    }
    set({ dirtyDocuments, dirtyOwners, documentSnapshots })
    syncNativeCount(Object.keys(dirtyDocuments).length)
  },
  claimEdit: ({ casePath, filePath, ownerId }) => {
    const key = editorDocumentKey(casePath, filePath)
    const currentOwner = get().editOwners[key]
    if (currentOwner && currentOwner !== ownerId) {
      return false
    }
    if (!currentOwner) {
      set((state) => ({
        editOwners: { ...state.editOwners, [key]: ownerId },
      }))
    }
    return true
  },
  releaseEdit: (casePath, filePath, ownerId) => {
    const key = editorDocumentKey(casePath, filePath)
    if (get().editOwners[key] !== ownerId) {
      return
    }
    set((state) => {
      const editOwners = { ...state.editOwners }
      delete editOwners[key]
      return { editOwners }
    })
  },
  publishFileRevision: (casePath, filePath, publisherId) => {
    const key = editorDocumentKey(casePath, filePath)
    set((state) => ({
      fileRevisions: {
        ...state.fileRevisions,
        [key]: {
          revision: (state.fileRevisions[key]?.revision ?? 0) + 1,
          publisherId,
        },
      },
    }))
  },
  publishDocumentSnapshot: (snapshot) => {
    const key = editorDocumentKey(snapshot.casePath, snapshot.filePath)
    set((state) => ({
      documentSnapshots: {
        ...state.documentSnapshots,
        [key]: {
          ...snapshot,
          casePath: resolvePath(snapshot.casePath),
          filePath: resolvePath(snapshot.filePath),
        },
      },
    }))
  },
  clearDocumentSnapshot: (casePath, filePath, ownerId) => {
    const key = editorDocumentKey(casePath, filePath)
    const snapshot = get().documentSnapshots[key]
    if (!snapshot || (ownerId && snapshot.ownerId !== ownerId)) {
      return
    }
    set((state) => {
      const documentSnapshots = { ...state.documentSnapshots }
      delete documentSnapshots[key]
      return { documentSnapshots }
    })
  },
  requestVersionHistory: (casePath, filePath) => {
    const key = editorDocumentKey(casePath, filePath)
    set((state) => ({
      versionHistoryRequests: {
        ...state.versionHistoryRequests,
        [key]: (state.versionHistoryRequests[key] ?? 0) + 1,
      },
    }))
  },
  consumeVersionHistoryRequest: (casePath, filePath, request) => {
    const key = editorDocumentKey(casePath, filePath)
    if (get().versionHistoryRequests[key] !== request) {
      return
    }
    set((state) => {
      const versionHistoryRequests = { ...state.versionHistoryRequests }
      delete versionHistoryRequests[key]
      return { versionHistoryRequests }
    })
  },
}))

export function getEditorDocumentSnapshot(
  casePath: string,
  filePath: string,
): EditorDocumentSnapshot | null {
  return useEditorSessionStore.getState().documentSnapshots[
    editorDocumentKey(casePath, filePath)
  ] ?? null
}

export function getDirtyDocuments(filter?: DirtyDocumentFilter): DirtyDocument[] {
  const state = useEditorSessionStore.getState()
  return Object.entries(state.dirtyDocuments)
    .filter(([key, document]) => (
      matchesDocumentFilter(document, filter)
      && matchingOwners(state.dirtyOwners[key] ?? [], filter).length > 0
    ))
    .map(([, document]) => document)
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
