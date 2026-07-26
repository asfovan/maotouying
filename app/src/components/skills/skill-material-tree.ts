import type { FileNode } from "@/types/case"

export type SkillMaterialRequiredKind = "file" | "directory"

export function filterSkillMaterialTree(
  nodes: FileNode[],
  requiredKind: SkillMaterialRequiredKind,
): FileNode[] {
  if (requiredKind === "file") {
    return nodes
  }

  return nodes.flatMap((node) => {
    if (!node.is_dir) {
      return []
    }

    return [{
      ...node,
      children: filterSkillMaterialTree(node.children ?? [], requiredKind),
    }]
  })
}
