import { CASE_FOLDER_MAP } from "@/lib/case-folders"
import { basename, joinPath } from "@/lib/path-utils"
import type { ActiveView } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

export type CaseImportTarget = "materials" | "evidence"

export const MATERIALS_ROOT_AUTO_COLLAPSE_THRESHOLD = 10

export function getImportTargetLabel(target: CaseImportTarget): string {
  return CASE_FOLDER_MAP[target].name
}

export function getImportTargetPath(casePath: string, target: CaseImportTarget): string {
  return joinPath(casePath, target)
}

export function getImportedDirectoryDestination(
  casePath: string,
  target: CaseImportTarget,
  sourceDirectory: string,
): string {
  return joinPath(getImportTargetPath(casePath, target), basename(sourceDirectory))
}

export function countFilesInTree(nodes: FileNode[]): number {
  return nodes.reduce((total, node) => {
    if (!node.is_dir) {
      return total + 1
    }

    return total + countFilesInTree(node.children ?? [])
  }, 0)
}

export function shouldAutoExpandTreeNode(options: {
  activeView: ActiveView
  depth: number
  node: FileNode
}): boolean {
  const { activeView, depth, node } = options

  if (depth >= 1) {
    return false
  }

  if (activeView !== "materials") {
    return true
  }

  if (!node.is_dir) {
    return true
  }

  return (node.children?.length ?? 0) <= MATERIALS_ROOT_AUTO_COLLAPSE_THRESHOLD
}
