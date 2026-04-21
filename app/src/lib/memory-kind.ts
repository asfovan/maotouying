import type { MemoryItem } from "@/types/memory"

export interface MemoryKindDefinition {
  key: MemoryItem["kind"]
  label: string
  description: string
}

export const MEMORY_KIND_DEFINITIONS: MemoryKindDefinition[] = [
  {
    key: "summary",
    label: "摘要",
    description: "适合存阶段结论、案件关键信息汇总。",
  },
  {
    key: "decision",
    label: "决策",
    description: "适合存已经确定的办案判断、策略选择、口径结论。",
  },
  {
    key: "followup",
    label: "待跟进",
    description: "适合存后续要补材料、要核实、要推进的事项。",
  },
  {
    key: "note",
    label: "备注",
    description: "适合存零散观察、补充说明、临时提醒。",
  },
]

export function getMemoryKindLabel(kind: MemoryItem["kind"]): string {
  return MEMORY_KIND_DEFINITIONS.find((definition) => definition.key === kind)?.label ?? kind
}
