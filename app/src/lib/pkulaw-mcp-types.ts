import type { PkulawMcpToolName } from "@/commands/pkulaw-mcp"

export interface GetLawListArguments {
  lawInput: {
    Title?: string
    Fulltext?: string
    StartImplementDate?: string
    EndImplementDate?: string
    Timeliness?: string[]
    Effectiveness?: string[]
  }
}

export interface SearchArticleArguments {
  text: string
  lib?: string
  timeliness?: string
  issue_department?: string
  implement_date_start?: string
  implement_date_end?: string
  size?: number
}

export interface GetArticleArguments {
  title: string
  number: string
}

export interface GetCaseListArguments {
  caseInput: {
    Title?: string
    Fulltext?: string
    CaseGrade?: string[]
    CaseClassName?: string
    DocumentAttr?: string[]
    Court?: string
    StartLastInstanceDate?: string
    EndLastInstanceDate?: string
  }
}

export interface SearchCaseArguments {
  text: string
  case_type?: string
  doc_type?: string
  courthouse_name?: string
  courthouse_province?: string
  decision_date_start?: string
  decision_date_end?: string
  size?: number
}

export interface RecognitionArguments {
  text: string
}

export interface GetLawItemContentArguments {
  title: string
  tiao_num: number
}

export interface GetLinkedContentArguments {
  message: string
}

export interface ProvisionReference {
  title: string
  article_number: string
}

export interface ProvisionAnswerReference extends ProvisionReference {
  text: string
}

export interface AdjustProvisionsArguments {
  userlaw?: ProvisionReference[]
  answerlaw?: ProvisionAnswerReference[]
  prompt?: string
}

export interface PkulawToolArgumentsMap {
  get_law_list: GetLawListArguments
  search_article: SearchArticleArguments
  get_article: GetArticleArguments
  get_case_list: GetCaseListArguments
  search_case: SearchCaseArguments
  anhao_recognition: RecognitionArguments
  law_recognition: RecognitionArguments
  get_law_item_content: GetLawItemContentArguments
  get_linked_content: GetLinkedContentArguments
  adjust_provisions: AdjustProvisionsArguments
}

export type PkulawToolArguments<T extends PkulawMcpToolName> =
  PkulawToolArgumentsMap[T]

export interface PkulawResultItem {
  id: string
  title: string
  subtitle?: string
  badges?: string[]
  metadata?: Array<{ label: string; value: string }>
  excerpt?: string
  content?: string
  sourceUrl?: string
  raw?: unknown
}

export interface PkulawNormalizedResult {
  items: PkulawResultItem[]
  total?: number
  summary?: string
  rawFallback?: string
}
