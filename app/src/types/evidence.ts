export const EVIDENCE_TYPES = [
  "书证",
  "物证",
  "视听资料",
  "电子数据",
  "证人证言",
  "当事人陈述",
  "鉴定意见",
  "勘验笔录",
  "其他",
] as const

export type EvidenceType = (typeof EVIDENCE_TYPES)[number]

export interface Evidence {
  id: string
  name: string
  type: EvidenceType
  path: string
  proves: string
  source: string
  createdAt: string
  updatedAt: string
  skillOrigin?: string
  notes?: string
}
