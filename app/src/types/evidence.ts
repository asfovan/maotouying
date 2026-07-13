/** 用户手工录入的证明子项（一组下按 1.2.3. 排列） */
export interface ProofItem {
  id: string
  sequence: number
  content: string
  status: "pending" | "processing" | "matched" | "unmatched" | "error"
}

/**
 * LLM 生成的证据表条目（1:N 对应一个 ProofItem）
 * 编号规则：
 * - 同一 ProofItem 仅一条时：groupNumber.proofSequence        → "1.1"
 * - 同一 ProofItem 多条时：  groupNumber.proofSequence + 字母  → "1.1a" "1.1b"
 */
export interface EvidenceTableEntry {
  id: string
  proofItemId: string
  number: string
  name: string
  dates: string[]
  content: string
  filePaths: string[]
  pageNumbers?: string
  manualPageNumbers?: string
  source?: "自有" | "第三方" | "其他"
  isPlaceholder: boolean
}

export interface EvidenceGroup {
  id: string
  groupNumber: number
  proves: string
  proofItems: ProofItem[]
  tableEntries: EvidenceTableEntry[]
}

export interface EvidenceBook {
  headerLeft?: string
  headerRight?: string
  groups: EvidenceGroup[]
  updatedAt: string
  matchCheckpoint?: {
    runId: string
    processedItemIds: string[]
    totalItems: number
    complete: boolean
    updatedAt: string
  }
}

/** page-map.json 的结构 */
export type PageMap = Record<string, number>
