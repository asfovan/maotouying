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

export interface FileNode {
  name: string
  path: string
  is_dir: boolean
  children?: FileNode[]
}
