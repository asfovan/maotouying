import { normalizePath, relativePath } from "@/lib/path-utils"
import type { FileNode } from "@/types/case"

export interface SearchSubmission {
  query: string
  directory: string
  relativeFilter: string
}

export interface SearchDirectoryNode {
  key: string
  name: string
  path: string
  relativePath: string
  children: SearchDirectoryNode[]
}

function compareDirectoryNames(left: FileNode, right: FileNode) {
  return left.name.localeCompare(right.name, "zh-CN")
}

export function buildSearchDirectoryTree(
  casePath: string,
  nodes: FileNode[],
): SearchDirectoryNode[] {
  return nodes
    .filter((node) => node.is_dir)
    .sort(compareDirectoryNames)
    .map((directory) => ({
      key: directory.path,
      name: directory.name,
      path: directory.path,
      relativePath: relativePath(casePath, directory.path) ?? directory.name,
      children: buildSearchDirectoryTree(casePath, directory.children ?? []),
    }))
}

export function collectSearchDirectoryPaths(nodes: SearchDirectoryNode[]): string[] {
  return nodes.flatMap((node) => [node.path, ...collectSearchDirectoryPaths(node.children)])
}

export function findSearchDirectoryAncestorKeys(
  nodes: SearchDirectoryNode[],
  targetPath: string,
): string[] {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return []
    }

    const childMatch = findSearchDirectoryAncestorKeys(node.children, targetPath)
    if (childMatch.length > 0 || node.children.some((child) => child.path === targetPath)) {
      return [node.key, ...childMatch]
    }
  }

  return []
}

export function createSearchSubmission(
  casePath: string,
  query: string,
  directory: string,
): SearchSubmission {
  const normalizedDirectory = normalizePath(directory || casePath).replace(/\/+$/, "")
  const normalizedCasePath = normalizePath(casePath).replace(/\/+$/, "")
  const relativeDirectory = relativePath(normalizedCasePath, normalizedDirectory) ?? ""

  return {
    query: query.trim(),
    directory: normalizedDirectory || normalizedCasePath,
    relativeFilter: relativeDirectory ? `${relativeDirectory.replace(/\/+$/, "")}/` : "",
  }
}

export function haveSearchConditionsChanged(
  submission: SearchSubmission | null,
  casePath: string,
  query: string,
  directory: string,
) {
  if (!submission) {
    return false
  }

  const current = createSearchSubmission(casePath, query, directory)
  return current.query !== submission.query || current.directory !== submission.directory
}

export function formatSearchDirectoryLabel(casePath: string, directory: string) {
  const relativeDirectory = relativePath(casePath, directory)
  return relativeDirectory ? `${relativeDirectory}/` : "全部"
}

export function isLatestSearchRequest(
  requestId: number,
  latestRequestId: number,
  casePath: string,
  currentCasePath: string,
) {
  return requestId === latestRequestId && casePath === currentCasePath
}
