export interface Case {
  name: string
  path: string
  caseNumber?: string
  caseType?: string
  createdAt: string
}

export interface CaseMetadata {
  name: string
  case_number?: string
  case_type?: string
  created_at: string
  updated_at: string
  version: number
}

export type MaterialCategory =
  | "contracts"
  | "evidence"
  | "correspondence"
  | "other"

export interface CaseFolderInfo {
  relativePath: string
  name: string
  description: string
  editable: boolean
  creatable: boolean
}

export interface FileNode {
  name: string
  path: string
  is_dir: boolean
  size?: number
  children?: FileNode[]
}
