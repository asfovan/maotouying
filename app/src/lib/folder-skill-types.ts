export const FOLDER_SKILL_BATCH_SIZE = 20
export const FOLDER_SKILL_CONFIRM_FILE_COUNT = 20
export const FOLDER_SKILL_CONFIRM_TOTAL_BYTES = 100 * 1024 * 1024
export const FOLDER_SKILL_CONFIRM_PDF_PAGES = 200
export const FOLDER_SKILL_MAX_ENTRIES = 5_000
export const FOLDER_SKILL_MAX_DEPTH = 8

export const FOLDER_SKILL_SUPPORTED_EXTENSIONS = [
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "yaml",
  "yml",
  "xml",
  "html",
  "pdf",
  "docx",
  "pptx",
  "xlsx",
  "xls",
  "odt",
  "ods",
  "odp",
] as const

export type FolderSkillStrategy = "comprehensive" | "retrieval"

export interface FolderSkillFileSnapshot {
  path: string
  relativePath: string
  sizeBytes: number | null
  modifiedNs: string | null
  extension: string
  supported: boolean
  pdfPages: number | null
  statisticsError?: string
}

export interface FolderSkillWorkload {
  totalFiles: number
  supportedFiles: number
  unsupportedFiles: number
  unreadableFiles: number
  totalBytes: number
  pdfFiles: number
  pdfTotalPages: number
  unknownSizeFiles: number
  unknownModifiedFiles: number
  unknownPdfPageFiles: number
  scanIssueCount: number
  files: FolderSkillFileSnapshot[]
  scanIssues: Array<{ path: string; message: string }>
}

export interface FolderSkillExecutionPlan {
  planId: string
  casePath: string
  targetDirectory: string
  instruction: string
  strategy: FolderSkillStrategy
  strategyReason: string
  searchTerms: string[]
  workload: FolderSkillWorkload
  directoryFingerprint: string
  batchSize: number
  estimatedBatchCount: number
  requiresConfirmation: boolean
  confirmationReasons: string[]
  userConfirmedSkipped: boolean
  createdAt: string
}

export type FolderSkillCoverageStatus = "running" | "paused" | "completed" | "partial"

export interface FolderSkillCoverageReport {
  mode: FolderSkillStrategy
  label: "全面材料分析" | "相关材料分析"
  status: FolderSkillCoverageStatus
  total: number
  completed: number
  failed: number
  skipped: number
  pending: number
  completeCoverage: boolean
  userConfirmedSkipped: boolean
  taskId?: string
  pauseReason?: string
}

export interface FolderSkillContinuation {
  taskId: string
  plan: FolderSkillExecutionPlan
}
